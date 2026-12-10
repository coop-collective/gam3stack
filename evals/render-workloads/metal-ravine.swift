import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import Metal
import simd

struct Fixture: Decodable {
    struct Bounds: Decodable {
        let radiusM: Float
        let minimumY: Float
        let maximumY: Float
    }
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
    let meshBounds: Bounds
    let workload: String
    let inputSha256: String
    let vertices: String
    let scenes: [Scene]
}

struct Camera {
    var viewProjection: simd_float4x4
    var cutoff: Float
    var frames: UInt32 = 0
    var samples: UInt32 = 0
    var frameWidthM: Float = 0
    var eye: SIMD4<Float> = .zero
    var center: SIMD4<Float> = .zero
}

struct BenchError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

let args = CommandLine.arguments
guard args.count >= 5, let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
    throw BenchError("Usage: metal-ravine METALLIB ARCHIVE FIXTURE GLB [GLB_OR_ATLAS_JSON ...]. A Metal device is required.")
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

struct Impostor: Decodable {
    let format: String
    let frames: Int
    let frameWidthM: Float
    let center: [Float]
    let image: String
    let alphaCutoff: Float
}

struct Geometry {
    let vertices: MTLBuffer?
    let indices: MTLBuffer
    let atlas: MTLTexture
    let cutoff: Float
    let doubleSided: Bool
    let sha256: String
    let impostor: Impostor?
    let samples: UInt32
}

func texture(_ encoded: Data, frames: Int = 1) throws -> MTLTexture {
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
    guard image.width % frames == 0, image.height % frames == 0 else {
        throw BenchError("Frame dimensions do not divide the atlas")
    }
    let frameWidth = image.width / frames, frameHeight = image.height / frames
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: frameWidth,
        height: frameHeight, mipmapped: true)
    if frames > 1 {
        descriptor.textureType = .type2DArray
        descriptor.arrayLength = frames * frames
    }
    descriptor.storageMode = .shared
    descriptor.usage = .shaderRead
    guard let atlas = device.makeTexture(descriptor: descriptor) else { throw BenchError("Cannot allocate crown texture") }
    for layer in 0..<(frames * frames) {
        let start = (layer / frames) * frameHeight * context.bytesPerRow + (layer % frames) * frameWidth * 4
        var width = frameWidth, height = frameHeight
        var pixels: [UInt8] = []
        pixels.reserveCapacity(width * height * 4)
        for y in 0..<height {
            pixels.append(contentsOf: UnsafeBufferPointer(start: texels + start + y * context.bytesPerRow, count: width * 4))
        }
        for level in 0..<atlas.mipmapLevelCount {
            pixels.withUnsafeBytes {
                atlas.replace(region: MTLRegionMake2D(0, 0, width, height), mipmapLevel: level, slice: layer,
                              withBytes: $0.baseAddress!, bytesPerRow: width * 4, bytesPerImage: width * height * 4)
            }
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
    }
    return atlas
}

func nodeTransform(_ node: [String: Any]) throws -> simd_float4x4 {
    func vector(_ field: String, default fallback: [Float]) throws -> [Float] {
        guard let value = node[field] else { return fallback }
        // Foundation's Float cast can reject a valid JSON decimal if it needs rounding.
        guard let numbers = value as? [NSNumber], numbers.count == fallback.count else {
            throw BenchError("Invalid glTF node \(field)")
        }
        let components = numbers.map(\.floatValue)
        guard components.allSatisfy(\.isFinite) else { throw BenchError("Non-finite glTF node \(field)") }
        return components
    }
    if node["matrix"] != nil {
        let m = try vector("matrix", default: Array(repeating: 0, count: 16))
        return simd_float4x4(SIMD4(m[0], m[1], m[2], m[3]), SIMD4(m[4], m[5], m[6], m[7]),
            SIMD4(m[8], m[9], m[10], m[11]), SIMD4(m[12], m[13], m[14], m[15]))
    }
    let t = try vector("translation", default: [0, 0, 0])
    let r = try vector("rotation", default: [0, 0, 0, 1])
    let s = try vector("scale", default: [1, 1, 1])
    var transform = simd_float4x4(simd_quatf(ix: r[0], iy: r[1], iz: r[2], r: r[3]))
    transform.columns.0 *= s[0]
    transform.columns.1 *= s[1]
    transform.columns.2 *= s[2]
    transform.columns.3 = SIMD4(t[0], t[1], t[2], 1)
    return transform
}

func foliage(_ url: URL) throws -> Geometry {
    let bytes = try Data(contentsOf: url)
    func integer(_ offset: Int) -> Int {
        bytes.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: UInt32.self))) }
    }
    guard bytes.count >= 28, integer(0) == 0x46546c67, integer(4) == 2, integer(8) == bytes.count,
          integer(12) <= bytes.count - 28 else { throw BenchError("Expected a binary glTF 2.0 foliage mesh") }
    let jsonEnd = 20 + integer(12)
    guard let json = try JSONSerialization.jsonObject(with: bytes[20..<jsonEnd]) as? [String: Any],
          let nodes = json["nodes"] as? [[String: Any]], nodes.count == 1, nodes[0]["mesh"] as? Int == 0,
          let meshes = json["meshes"] as? [[String: Any]], meshes.count == 1,
          let primitive = meshes[0]["primitives"] as? [[String: Any]], primitive.count == 1,
          let attrs = primitive[0]["attributes"] as? [String: Int],
          let accessors = json["accessors"] as? [[String: Any]], let views = json["bufferViews"] as? [[String: Any]],
          let pos = attrs["POSITION"], let uv = attrs["TEXCOORD_0"], let index = primitive[0]["indices"] as? Int,
          let materials = json["materials"] as? [[String: Any]],
          let mat = primitive[0]["material"] as? Int, materials.indices.contains(mat), materials[mat]["alphaMode"] as? String == "MASK",
          let pbr = materials[mat]["pbrMetallicRoughness"] as? [String: Any],
          let baseColor = pbr["baseColorTexture"] as? [String: Any], let tex = baseColor["index"] as? Int,
          (baseColor["texCoord"] as? Int ?? 0) == 0, baseColor["extensions"] == nil,
          let textures = json["textures"] as? [[String: Any]], textures.indices.contains(tex),
          let images = json["images"] as? [[String: Any]], let source = textures[tex]["source"] as? Int,
          images.indices.contains(source), let image = images[source]["bufferView"] as? Int else {
        throw BenchError("Expected a single-primitive masked ravine mesh with an embedded UV0 base color")
    }
    let material = materials[mat]
    let transform = try nodeTransform(nodes[0])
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
          let imageSize = views[image]["byteLength"] as? Int else { throw BenchError("Inconsistent foliage geometry") }
    func component(_ offset: Int) -> Float { Float(bitPattern: UInt32(integer(offset))) }
    var points: [Float] = []
    for vertex in 0..<(positions.count / 12) {
        let p = positions.lowerBound + vertex * 12, t = coords.lowerBound + vertex * 8
        let v = transform * SIMD4(component(p), component(p + 4), component(p + 8), 1)
        let b = fixture.meshBounds
        guard hypot(v.x, v.z) <= b.radiusM, v.y >= b.minimumY, v.y <= b.maximumY else {
            throw BenchError("Foliage mesh exceeds the fixture's culling bounds")
        }
        points.append(contentsOf: [v.x, v.y, v.z, component(t), component(t + 4)])
    }
    let atlas = try texture(bytes[try range(image, 0, imageSize)])
    let sha256 = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    return try Geometry(vertices: buffer(points.withUnsafeBytes { Data($0) }), indices: buffer(bytes[indices]),
        atlas: atlas, cutoff: (material["alphaCutoff"] as? NSNumber)?.floatValue ?? 0.5,
        doubleSided: material["doubleSided"] as? Bool ?? false,
        sha256: sha256, impostor: nil, samples: 0)
}

func impostors(_ url: URL) throws -> [Geometry] {
    let bytes = try Data(contentsOf: url)
    let metadata = try JSONDecoder().decode(Impostor.self, from: bytes)
    let half = metadata.frameWidthM / 2
    let b = fixture.meshBounds
    guard metadata.format == "gam3-octahedral-atlas-v1",
          (2...16).contains(metadata.frames), metadata.frameWidthM > 0, metadata.center.count == 3,
          metadata.center.allSatisfy(\.isFinite), (0...1).contains(metadata.alphaCutoff),
          hypot(metadata.center[0], metadata.center[2]) + half * sqrt(2.0) <= b.radiusM,
          metadata.center[1] - half >= b.minimumY, metadata.center[1] + half <= b.maximumY,
          !metadata.image.isEmpty, !metadata.image.contains("/"),
          metadata.image != ".", metadata.image != ".." else {
        throw BenchError("Invalid impostor metadata or plane exceeds the fixture's culling bounds")
    }
    let image = try Data(contentsOf: url.deletingLastPathComponent().appendingPathComponent(metadata.image))
    let atlas = try texture(image, frames: metadata.frames)
    let quad: [UInt16] = [0, 1, 2, 2, 1, 3]
    let indices = try buffer(quad.withUnsafeBytes { Data($0) })
    let sha256 = SHA256.hash(data: bytes + image).map { String(format: "%02x", $0) }.joined()
    return [1, 3].map { samples in
        Geometry(vertices: nil, indices: indices, atlas: atlas, cutoff: metadata.alphaCutoff,
                 doubleSided: true, sha256: sha256, impostor: metadata, samples: samples)
    }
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
let impostorPipeline = try pipeline("impostorVertex", "impostorFragment")
let depthDescriptor = MTLDepthStencilDescriptor()
depthDescriptor.depthCompareFunction = .less
depthDescriptor.isDepthWriteEnabled = true
guard let depthState = device.makeDepthStencilState(descriptor: depthDescriptor) else { throw BenchError("Cannot create depth state") }

func draw(_ mesh: Geometry, _ batch: Batch, _ viewProjection: simd_float4x4, _ eye: [Float]) throws -> Double {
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
    if let impostor = mesh.impostor {
        camera.eye = SIMD4(eye[0], eye[1], eye[2], 0)
        camera.center = SIMD4(impostor.center[0], impostor.center[1], impostor.center[2], 0)
        camera.frameWidthM = impostor.frameWidthM
        camera.frames = UInt32(impostor.frames)
        camera.samples = mesh.samples
    }
    encoder.setDepthStencilState(depthState)
    encoder.setRenderPipelineState(terrainPipeline)
    encoder.setVertexBuffer(terrainVertices, offset: 0, index: 0)
    encoder.setVertexBytes(&camera, length: MemoryLayout<Camera>.stride, index: 2)
    encoder.drawIndexedPrimitives(type: .triangle, indexCount: batch.indices.length / 4, indexType: .uint32,
                                  indexBuffer: batch.indices, indexBufferOffset: 0)
    encoder.setRenderPipelineState(mesh.impostor == nil ? crownPipeline : impostorPipeline)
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

func capture(_ pixels: [UInt32], _ file: URL) throws {
    // This image is opaque for inspection; the render target's alpha measures foliage coverage.
    let opaque = pixels.map { $0 | 0xFF000000 }
    let bytes = opaque.withUnsafeBytes { Data($0) }
    let format = CGBitmapInfo.byteOrder32Little.union(CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue))
    guard let provider = CGDataProvider(data: bytes as CFData),
          let image = CGImage(width: fixture.width, height: fixture.height, bitsPerComponent: 8, bitsPerPixel: 32,
                             bytesPerRow: fixture.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                             bitmapInfo: format, provider: provider, decode: nil, shouldInterpolate: false,
                             intent: .defaultIntent),
          let destination = CGImageDestinationCreateWithURL(file as CFURL, "public.png" as CFString, 1, nil) else {
        throw BenchError("Cannot create render capture")
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { throw BenchError("Cannot save render capture") }
}

let urls = args.dropFirst(4).map { URL(fileURLWithPath: $0) }
let inputs = try urls.flatMap { url -> [(Geometry, String)] in
    if url.pathExtension == "json" {
        return try impostors(url).map { ($0, "\(url.lastPathComponent)-\($0.samples)sample") }
    }
    return [(try foliage(url), url.lastPathComponent)]
}
let models = inputs.map { $0.0 }
let captures = ProcessInfo.processInfo.environment["GAM3_METAL_CAPTURES"].map { URL(fileURLWithPath: $0) }
let repeatCount = 36, warmup = 6
var scenes: [[String: Any]] = []
for (sceneIndex, scene) in fixture.scenes.enumerated() {
    let view = try projection(scene)
    let batches = try [batch(scene.all), batch(scene.culled)]
    let cases = models.indices.flatMap { model in batches.indices.map { (model, $0) } }
    var observations = Array(repeating: [Double](), count: cases.count)
    for repetition in 0..<repeatCount {
        for offset in cases.indices {
            let i = (offset + repetition) % cases.count
            let (model, batch) = cases[i]
            let ms = try draw(models[model], batches[batch], view, scene.eye)
            if repetition >= warmup { observations[i].append(ms) }
        }
    }
    var outputs: [[String: Any]] = []
    var referenceMask: [Bool] = []
    for model in models.indices {
        _ = try draw(models[model], batches[0], view, scene.eye)
        let all = pixels()
        _ = try draw(models[model], batches[1], view, scene.eye)
        let culled = pixels()
        if let captures {
            let file = captures.appendingPathComponent("view-\(sceneIndex)-model-\(model).png")
            try capture(culled, file)
        }
        let changed = zip(all, culled).filter { $0 != $1 }.count
        let mask = all.map { $0 >> 24 != 0 }
        let foliagePixels = mask.filter { $0 }.count
        guard foliagePixels > 0, changed == 0 else {
            throw BenchError("No foliage coverage or \(changed) pixels changed with culling in \(scene.name)")
        }
        if model == 0 { referenceMask = mask }
        var shared = 0, occupied = 0
        for (a, b) in zip(referenceMask, mask) {
            if a && b { shared += 1 }
            if a || b { occupied += 1 }
        }
        for index in batches.indices {
            let batch = batches[index]
            let samples = observations[model * 2 + index]
            let times = samples.sorted()
            let median = (times[(times.count - 1) / 2] + times[times.count / 2]) / 2
            let p95 = times[Int(ceil(Double(times.count) * 0.95)) - 1]
            let triangles = models[model].indices.length / 6 * batch.metadata.instanceCount
            var result: [String: Any] = ["proxy": inputs[model].1, "modelSha256": models[model].sha256,
                "culled": index == 1, "foliagePixels": foliagePixels, "coverageIoU": Double(shared) / Double(occupied),
                "children": batch.metadata.children, "instances": batch.metadata.instanceCount,
                "terrainTriangles": batch.indices.length / 12, "instanceTriangles": triangles,
                "gpuMs": samples, "medianGpuMs": median, "p95GpuMs": p95]
            if fixture.workload == "horizon" {
                result["canopyPixels"] = foliagePixels
                result["crowns"] = batch.metadata.instanceCount
                result["crownTriangles"] = triangles
            }
            outputs.append(result)
        }
    }
    scenes.append(["name": scene.name, "cases": outputs])
}

var report: [String: Any] = ["device": device.name, "size": [fixture.width, fixture.height], "workload": fixture.workload,
    "inputSha256": fixture.inputSha256, "cullingPixelsChanged": 0, "scenes": scenes]
if fixture.workload == "horizon" { report["horizonInputSha256"] = fixture.inputSha256 }
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]))
