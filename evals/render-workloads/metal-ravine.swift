import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import Metal
import simd

struct Fixture: Decodable {
    struct Batches: Decodable {
        let children: Int
        let instanceCount: Int
        let indices: String
        let instances: String
    }
    struct Scene: Decodable {
        let name: String
        let eye: [Float]
        let target: [Float]
        let all: Batches
        let culled: Batches
    }
    let width: Int
    let height: Int
    let fovY: Float
    let near: Float
    let far: Float
    let crownRadiusM: Float
    let horizonInputSha256: String
    let vertices: String
    let scenes: [Scene]
}

struct Camera {
    var viewProjection: simd_float4x4
    var cutoff: Float
}

struct BenchError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

let args = CommandLine.arguments
guard args.count >= 5, let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
    throw BenchError("Usage: metal-ravine METALLIB ARCHIVE FIXTURE PROXY_GLB [PROXY_GLB ...]. A Metal device is required.")
}
let directory = URL(fileURLWithPath: args[3])
let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: directory.appendingPathComponent("workload.json")))
let library = try device.makeLibrary(URL: URL(fileURLWithPath: args[1]))
let archiveDescriptor = MTLBinaryArchiveDescriptor()
archiveDescriptor.url = URL(fileURLWithPath: args[2])
let archive = try device.makeBinaryArchive(descriptor: archiveDescriptor)

func buffer(_ bytes: Data) throws -> MTLBuffer {
    let result = bytes.withUnsafeBytes { raw in
        raw.baseAddress.flatMap { device.makeBuffer(bytes: $0, length: raw.count) }
    }
    guard let result, !bytes.isEmpty else { throw BenchError("Cannot allocate a nonempty benchmark buffer") }
    return result
}

struct Geometry {
    let vertices: MTLBuffer
    let indices: MTLBuffer
    let atlas: MTLTexture
    let cutoff: Float
    let doubleSided: Bool
    let sha256: String
}

func texture(_ encoded: Data) throws -> MTLTexture {
    guard let source = CGImageSourceCreateWithData(encoded as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
              bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue), let data = context.data else {
        throw BenchError("Cannot decode embedded crown texture")
    }
    context.setBlendMode(.copy)
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    // Sample straight alpha, including when the filter blends into a transparent texel.
    let texels = data.assumingMemoryBound(to: UInt8.self)
    for i in stride(from: 0, to: context.bytesPerRow * image.height, by: 4) {
        let alpha = Int(texels[i + 3])
        if alpha == 0 || alpha == 255 { continue }
        for channel in 0..<3 { texels[i + channel] = UInt8(min(255, (Int(texels[i + channel]) * 255 + alpha / 2) / alpha)) }
    }
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: image.width,
        height: image.height, mipmapped: true)
    descriptor.storageMode = .shared
    descriptor.usage = .shaderRead
    guard let atlas = device.makeTexture(descriptor: descriptor) else { throw BenchError("Cannot allocate crown texture") }
    var width = image.width, height = image.height
    var pixels = Array(UnsafeBufferPointer(start: texels, count: context.bytesPerRow * height))
    for level in 0..<atlas.mipmapLevelCount {
        pixels.withUnsafeBytes { atlas.replace(region: MTLRegionMake2D(0, 0, width, height), mipmapLevel: level,
                                               withBytes: $0.baseAddress!, bytesPerRow: width * 4) }
        if width == 1 && height == 1 { break }
        let nextWidth = max(1, width / 2), nextHeight = max(1, height / 2)
        var smaller = [UInt8](repeating: 0, count: nextWidth * nextHeight * 4)
        for y in 0..<nextHeight {
            let top = y * height / nextHeight, bottom = (y + 1) * height / nextHeight
            for x in 0..<nextWidth {
                let left = x * width / nextWidth, right = (x + 1) * width / nextWidth
                let count = (bottom - top) * (right - left)
                for channel in 0..<4 {
                    var sum = 0
                    for row in top..<bottom {
                        for col in left..<right { sum += Int(pixels[(row * width + col) * 4 + channel]) }
                    }
                    smaller[(y * nextWidth + x) * 4 + channel] = UInt8((sum + count / 2) / count)
                }
            }
        }
        pixels = smaller
        width = nextWidth
        height = nextHeight
    }
    return atlas
}

func crown(_ url: URL) throws -> Geometry {
    let bytes = try Data(contentsOf: url)
    func integer(_ offset: Int) -> Int {
        bytes.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: UInt32.self))) }
    }
    guard bytes.count >= 28, integer(0) == 0x46546c67, integer(4) == 2, integer(8) == bytes.count,
          integer(12) <= bytes.count - 28 else { throw BenchError("Expected a binary glTF 2.0 canopy proxy") }
    let jsonEnd = 20 + integer(12)
    guard let json = try JSONSerialization.jsonObject(with: bytes[20..<jsonEnd]) as? [String: Any],
          let primitive = (json["meshes"] as? [[String: Any]])?.first?["primitives"] as? [[String: Any]], primitive.count == 1,
          let attrs = primitive[0]["attributes"] as? [String: Int],
          let accessors = json["accessors"] as? [[String: Any]], let views = json["bufferViews"] as? [[String: Any]],
          let pos = attrs["POSITION"], let uv = attrs["TEXCOORD_0"], let index = primitive[0]["indices"] as? Int,
          let material = (json["materials"] as? [[String: Any]])?.first, material["alphaMode"] as? String == "MASK",
          let image = (json["images"] as? [[String: Any]])?.first?["bufferView"] as? Int else {
        throw BenchError("Expected a baked single-primitive masked ravine proxy with an embedded atlas")
    }
    func range(_ view: Int, _ offset: Int, _ count: Int) throws -> Range<Int> {
        guard views.indices.contains(view), let size = views[view]["byteLength"] as? Int,
              offset >= 0, count >= 0, offset <= size, count <= size - offset else {
            throw BenchError("Invalid glTF buffer view")
        }
        let start = jsonEnd + 8 + (views[view]["byteOffset"] as? Int ?? 0) + offset
        guard start >= jsonEnd + 8, start <= bytes.count, count <= bytes.count - start else {
            throw BenchError("Truncated glTF buffer")
        }
        return start..<(start + count)
    }
    func attribute(_ id: Int, _ type: Int, _ stride: Int) throws -> Range<Int> {
        guard accessors.indices.contains(id), let view = accessors[id]["bufferView"] as? Int,
              views.indices.contains(view), views[view]["byteStride"] == nil,
              accessors[id]["componentType"] as? Int == type, let count = accessors[id]["count"] as? Int,
              count > 0, count <= bytes.count / stride else { throw BenchError("Invalid glTF accessor") }
        return try range(view, accessors[id]["byteOffset"] as? Int ?? 0, count * stride)
    }
    let positions = try attribute(pos, 5126, 12), coords = try attribute(uv, 5126, 8)
    let indices = try attribute(index, 5123, 2)
    guard positions.count / 12 == coords.count / 8, indices.count % 6 == 0, views.indices.contains(image),
          let imageSize = views[image]["byteLength"] as? Int else { throw BenchError("Inconsistent crown geometry") }
    func component(_ offset: Int) -> Float { Float(bitPattern: UInt32(integer(offset))) }
    var points: [Float] = []
    for vertex in 0..<(positions.count / 12) {
        let p = positions.lowerBound + vertex * 12, t = coords.lowerBound + vertex * 8
        let x = component(p), y = component(p + 4), z = component(p + 8)
        guard hypot(x, z) <= fixture.crownRadiusM, y >= -1, y <= 11 else {
            throw BenchError("Crown proxy exceeds the horizon culling bounds")
        }
        points.append(contentsOf: [x, y, z, component(t), component(t + 4)])
    }
    let atlas = try texture(bytes[try range(image, 0, imageSize)])
    let sha256 = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    return try Geometry(vertices: buffer(points.withUnsafeBytes { Data($0) }), indices: buffer(bytes[indices]),
        atlas: atlas, cutoff: material["alphaCutoff"] as? Float ?? 0.5, doubleSided: material["doubleSided"] as? Bool ?? false,
        sha256: sha256)
}

struct Batch {
    let metadata: Fixture.Batches
    let indices: MTLBuffer
    let crowns: MTLBuffer
}

func batch(_ metadata: Fixture.Batches) throws -> Batch {
    let indices = try buffer(Data(contentsOf: directory.appendingPathComponent(metadata.indices)))
    let crowns = try buffer(Data(contentsOf: directory.appendingPathComponent(metadata.instances)))
    guard indices.length % 12 == 0, crowns.length / 20 == metadata.instanceCount, crowns.length % 20 == 0 else {
        throw BenchError("Inconsistent fixture arrays")
    }
    return Batch(metadata: metadata, indices: indices, crowns: crowns)
}

func projection(_ scene: Fixture.Scene) throws -> simd_float4x4 {
    guard scene.eye.count == 3, scene.target.count == 3 else { throw BenchError("Invalid camera vectors") }
    let eye = SIMD3(scene.eye[0], scene.eye[1], scene.eye[2]), target = SIMD3(scene.target[0], scene.target[1], scene.target[2])
    let z = normalize(eye - target), x = normalize(cross(SIMD3(0, 1, 0), z)), y = cross(z, x)
    let view = simd_float4x4(SIMD4(x.x, y.x, z.x, 0), SIMD4(x.y, y.y, z.y, 0), SIMD4(x.z, y.z, z.z, 0),
                            SIMD4(-dot(x, eye), -dot(y, eye), -dot(z, eye), 1))
    let fy = 1 / tan(fixture.fovY * .pi / 360), fx = fy * Float(fixture.height) / Float(fixture.width)
    let zn = fixture.near, zf = fixture.far
    return simd_float4x4(SIMD4(fx, 0, 0, 0), SIMD4(0, fy, 0, 0), SIMD4(0, 0, zf / (zn - zf), -1),
                         SIMD4(0, 0, zn * zf / (zn - zf), 0)) * view
}

func target(_ format: MTLPixelFormat) throws -> MTLTexture {
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: fixture.width, height: fixture.height, mipmapped: false)
    descriptor.storageMode = format == .bgra8Unorm ? .shared : .private
    descriptor.usage = .renderTarget
    guard let result = device.makeTexture(descriptor: descriptor) else { throw BenchError("Cannot allocate render target") }
    return result
}

func pipeline(_ vertex: String, _ fragment: String) throws -> MTLRenderPipelineState {
    let descriptor = MTLRenderPipelineDescriptor()
    descriptor.vertexFunction = library.makeFunction(name: vertex)
    descriptor.fragmentFunction = library.makeFunction(name: fragment)
    descriptor.colorAttachments[0].pixelFormat = .bgra8Unorm
    descriptor.depthAttachmentPixelFormat = .depth32Float
    descriptor.binaryArchives = [archive]
    return try device.makeRenderPipelineState(descriptor: descriptor, options: .failOnBinaryArchiveMiss, reflection: nil)
}

let color = try target(.bgra8Unorm), depth = try target(.depth32Float)
let terrainVertices = try buffer(Data(contentsOf: directory.appendingPathComponent(fixture.vertices)))
let terrainPipeline = try pipeline("terrainVertex", "terrainFragment")
let crownPipeline = try pipeline("crownVertex", "crownFragment")
let depthDescriptor = MTLDepthStencilDescriptor()
depthDescriptor.depthCompareFunction = .less
depthDescriptor.isDepthWriteEnabled = true
guard let depthState = device.makeDepthStencilState(descriptor: depthDescriptor) else { throw BenchError("Cannot create depth state") }

func draw(_ mesh: Geometry, _ batch: Batch, _ viewProjection: simd_float4x4) throws -> Double {
    let pass = MTLRenderPassDescriptor()
    pass.colorAttachments[0].texture = color
    pass.colorAttachments[0].loadAction = .clear
    pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
    pass.colorAttachments[0].storeAction = .store
    pass.depthAttachment.texture = depth
    pass.depthAttachment.loadAction = .clear
    pass.depthAttachment.clearDepth = 1
    pass.depthAttachment.storeAction = .dontCare
    guard let command = queue.makeCommandBuffer(), let encoder = command.makeRenderCommandEncoder(descriptor: pass) else {
        throw BenchError("Cannot encode render pass")
    }
    var camera = Camera(viewProjection: viewProjection, cutoff: mesh.cutoff)
    encoder.setDepthStencilState(depthState)
    encoder.setRenderPipelineState(terrainPipeline)
    encoder.setVertexBuffer(terrainVertices, offset: 0, index: 0)
    encoder.setVertexBytes(&camera, length: MemoryLayout<Camera>.stride, index: 2)
    encoder.drawIndexedPrimitives(type: .triangle, indexCount: batch.indices.length / 4, indexType: .uint32,
                                  indexBuffer: batch.indices, indexBufferOffset: 0)
    encoder.setRenderPipelineState(crownPipeline)
    encoder.setFrontFacing(.counterClockwise)
    encoder.setCullMode(mesh.doubleSided ? .none : .back)
    encoder.setVertexBuffer(mesh.vertices, offset: 0, index: 0)
    encoder.setVertexBuffer(batch.crowns, offset: 0, index: 1)
    encoder.setFragmentBytes(&camera, length: MemoryLayout<Camera>.stride, index: 0)
    encoder.setFragmentTexture(mesh.atlas, index: 0)
    encoder.drawIndexedPrimitives(type: .triangle, indexCount: mesh.indices.length / 2, indexType: .uint16,
        indexBuffer: mesh.indices, indexBufferOffset: 0, instanceCount: batch.metadata.instanceCount)
    encoder.endEncoding()
    command.commit()
    command.waitUntilCompleted()
    guard command.status == .completed, command.gpuEndTime > command.gpuStartTime else {
        throw command.error ?? BenchError("GPU timestamps were unavailable")
    }
    return (command.gpuEndTime - command.gpuStartTime) * 1000
}

func pixels() -> [UInt32] {
    var result = [UInt32](repeating: 0, count: fixture.width * fixture.height)
    result.withUnsafeMutableBytes { bytes in
        color.getBytes(bytes.baseAddress!, bytesPerRow: fixture.width * 4,
            from: MTLRegionMake2D(0, 0, fixture.width, fixture.height), mipmapLevel: 0)
    }
    return result
}

let urls = args.dropFirst(4).map { URL(fileURLWithPath: $0) }
let models = try urls.map(crown)
let repeatCount = 36, warmup = 6
var scenes: [[String: Any]] = []
for scene in fixture.scenes {
    let view = try projection(scene)
    let batches = try [batch(scene.all), batch(scene.culled)]
    let cases = models.indices.flatMap { model in batches.indices.map { (model, $0) } }
    var observations = Array(repeating: [Double](), count: cases.count)
    for repetition in 0..<repeatCount {
        for offset in cases.indices {
            let i = (offset + repetition) % cases.count
            let (model, batch) = cases[i]
            let ms = try draw(models[model], batches[batch], view)
            if repetition >= warmup { observations[i].append(ms) }
        }
    }
    var outputs: [[String: Any]] = []
    for model in models.indices {
        _ = try draw(models[model], batches[0], view)
        let all = pixels()
        _ = try draw(models[model], batches[1], view)
        let culled = pixels()
        let changed = zip(all, culled).filter { $0 != $1 }.count
        let canopyPixels = all.filter { $0 >> 24 != 0 }.count
        guard canopyPixels > 0, changed == 0 else { throw BenchError("Horizon culling changed \(changed) pixels in \(scene.name)") }
        for index in batches.indices {
            let batch = batches[index]
            let samples = observations[model * 2 + index]
            let times = samples.sorted()
            let median = (times[(times.count - 1) / 2] + times[times.count / 2]) / 2
            let p95 = times[Int(ceil(Double(times.count) * 0.95)) - 1]
            outputs.append(["proxy": urls[model].lastPathComponent, "modelSha256": models[model].sha256,
                "culled": index == 1, "canopyPixels": canopyPixels, "children": batch.metadata.children,
                "crowns": batch.metadata.instanceCount, "terrainTriangles": batch.indices.length / 12,
                "crownTriangles": models[model].indices.length / 6 * batch.metadata.instanceCount,
                "gpuMs": samples, "medianGpuMs": median, "p95GpuMs": p95])
        }
    }
    scenes.append(["name": scene.name, "cases": outputs])
}

let report: [String: Any] = ["device": device.name, "size": [fixture.width, fixture.height],
    "horizonInputSha256": fixture.horizonInputSha256, "cullingPixelsChanged": 0, "scenes": scenes]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]))
