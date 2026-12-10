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
        let detailCells: Int?
        let instanceCount: Int
        let indices: String
        let instances: String
        let drawCounts: [Int]?
    }
    struct Scene: Decodable {
        let name: String
        let eye: [Float]
        let target: [Float]
        let all: Batches
        let culled: Batches
        let subcells: Batches?
        let roi: [Int]?
    }
    let width: Int
    let height: Int
    let fovY: Float
    let near: Float
    let far: Float
    let meshBounds: Bounds
    let densityViewsSha256: String?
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
    var hemispheres: UInt32 = 1
    var textureRepeat: UInt32 = 0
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
    let sourceSha256: String?
    let hemispheres: Int?
}

struct MeshPart {
    let vertices: MTLBuffer?
    let indices: MTLBuffer
    let atlas: MTLTexture
    var cutoff: Float
    let doubleSided: Bool
    let textureRepeat: Bool
}

struct Geometry {
    var parts: [MeshPart]
    let sha256: String
    let impostor: Impostor?
    let samples: UInt32

    var triangles: Int { parts.reduce(0) { $0 + $1.indices.length / 6 } }
}

func texture(_ encoded: Data, frames: Int = 1, hemispheres: Int = 1) throws -> MTLTexture {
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
    let rows = frames * hemispheres
    guard image.width % frames == 0, image.height % rows == 0 else {
        throw BenchError("Frame dimensions do not divide the atlas")
    }
    let frameWidth = image.width / frames, frameHeight = image.height / rows
    guard frames == 1 || frameWidth == frameHeight else { throw BenchError("Atlas frames must be square") }
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: frameWidth,
        height: frameHeight, mipmapped: true)
    if frames > 1 {
        descriptor.textureType = .type2DArray
        descriptor.arrayLength = frames * rows
    }
    descriptor.storageMode = .shared
    descriptor.usage = .shaderRead
    guard let atlas = device.makeTexture(descriptor: descriptor) else { throw BenchError("Cannot allocate crown texture") }
    for layer in 0..<(frames * rows) {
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

func foliage(_ url: URL, reference: Bool = false) throws -> Geometry {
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
          let primitives = meshes[0]["primitives"] as? [[String: Any]], primitives.count == (reference ? 2 : 1),
          let accessors = json["accessors"] as? [[String: Any]], let views = json["bufferViews"] as? [[String: Any]],
          let materials = json["materials"] as? [[String: Any]],
          let textures = json["textures"] as? [[String: Any]], let images = json["images"] as? [[String: Any]] else {
        throw BenchError("Expected a ravine mesh with one node and embedded UV0 base color")
    }
    if reference {
        guard fixture.workload == "horizon",
              (json["asset"] as? [String: Any])?["generator"] as? String == "gam3stack close tree baker",
              let extras = json["extras"] as? [String: Any], extras["paletteIndex"] as? Int == 0,
              extras["heightM"] as? Double == 12, extras["pivot"] as? String == "ground-center" else {
            throw BenchError("The horizon reference requires the generated 12 m canopy-close.glb")
        }
    }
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
    func component(_ offset: Int) -> Float { Float(bitPattern: UInt32(integer(offset))) }
    let parts = try primitives.enumerated().map { slot, primitive in
        guard let attrs = primitive["attributes"] as? [String: Int],
              let pos = attrs["POSITION"], let uv = attrs["TEXCOORD_0"], let index = primitive["indices"] as? Int,
              let mat = primitive["material"] as? Int, materials.indices.contains(mat),
              let pbr = materials[mat]["pbrMetallicRoughness"] as? [String: Any],
              let baseColor = pbr["baseColorTexture"] as? [String: Any], let tex = baseColor["index"] as? Int,
              (baseColor["texCoord"] as? Int ?? 0) == 0, baseColor["extensions"] == nil,
              textures.indices.contains(tex), let source = textures[tex]["source"] as? Int,
              images.indices.contains(source), let image = images[source]["bufferView"] as? Int,
              views.indices.contains(image), let imageSize = views[image]["byteLength"] as? Int else {
            throw BenchError("Expected indexed ravine triangles with embedded UV0 base color")
        }
        let material = materials[mat]
        let opaqueWood = reference && slot == 0
        let mode = material["alphaMode"] as? String ?? "OPAQUE"
        guard mode == (opaqueWood ? "OPAQUE" : "MASK") else {
            throw BenchError("Unexpected alpha mode for ravine foliage")
        }
        if reference {
            let wrap = opaqueWood ? 10497 : 33071
            guard material["doubleSided"] as? Bool == true,
                  let samplers = json["samplers"] as? [[String: Any]],
                  let sampler = textures[tex]["sampler"] as? Int, samplers.indices.contains(sampler),
                  samplers[sampler]["wrapS"] as? Int == wrap, samplers[sampler]["wrapT"] as? Int == wrap else {
                throw BenchError("Unexpected sidedness or texture wrap for close canopy")
            }
        }
        let positions = try attribute(pos, 5126, 12), coords = try attribute(uv, 5126, 8)
        let indices = try attribute(index, 5123, 2)
        guard positions.count / 12 == coords.count / 8, indices.count % 6 == 0 else {
            throw BenchError("Inconsistent foliage geometry")
        }
        var points: [Float] = []
        let scale: Float = reference ? 10.0 / 12 : 1
        for vertex in 0..<(positions.count / 12) {
            let p = positions.lowerBound + vertex * 12, t = coords.lowerBound + vertex * 8
            let v = (transform * SIMD4(component(p), component(p + 4), component(p + 8), 1)) * scale
            let b = fixture.meshBounds
            guard hypot(v.x, v.z) <= b.radiusM, v.y >= b.minimumY, v.y <= b.maximumY else {
                throw BenchError("Foliage mesh exceeds the fixture's culling bounds")
            }
            points.append(contentsOf: [v.x, v.y, v.z, component(t), component(t + 4)])
        }
        let atlas = try texture(bytes[try range(image, 0, imageSize)])
        return try MeshPart(vertices: buffer(points.withUnsafeBytes { Data($0) }), indices: buffer(bytes[indices]),
            atlas: atlas, cutoff: opaqueWood ? 0 : (material["alphaCutoff"] as? NSNumber)?.floatValue ?? 0.5,
            doubleSided: material["doubleSided"] as? Bool ?? false, textureRepeat: opaqueWood)
    }
    let sha256 = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    return Geometry(parts: parts, sha256: sha256, impostor: nil, samples: 0)
}

func impostors(_ url: URL) throws -> [Geometry] {
    let bytes = try Data(contentsOf: url)
    let metadata = try JSONDecoder().decode(Impostor.self, from: bytes)
    let half = metadata.frameWidthM / 2
    let b = fixture.meshBounds
    let hemispheres = metadata.hemispheres ?? 1
    let validFormat = (metadata.format == "gam3-octahedral-atlas-v1" && hemispheres == 1) ||
                      (metadata.format == "gam3-octahedral-atlas-v2" && hemispheres == 2)
    guard validFormat,
          (2...16).contains(metadata.frames), metadata.frameWidthM > 0, metadata.center.count == 3,
          metadata.center.allSatisfy(\.isFinite), (0...1).contains(metadata.alphaCutoff),
          hypot(metadata.center[0], metadata.center[2]) + half * sqrt(2.0) <= b.radiusM,
          metadata.center[1] - half >= b.minimumY, metadata.center[1] + half <= b.maximumY,
          !metadata.image.isEmpty, !metadata.image.contains("/"),
          metadata.image != ".", metadata.image != ".." else {
        throw BenchError("Invalid impostor metadata or plane exceeds the fixture's culling bounds")
    }
    let image = try Data(contentsOf: url.deletingLastPathComponent().appendingPathComponent(metadata.image))
    let atlas = try texture(image, frames: metadata.frames, hemispheres: hemispheres)
    let quad: [UInt16] = [0, 1, 2, 2, 1, 3]
    let indices = try buffer(quad.withUnsafeBytes { Data($0) })
    let sha256 = SHA256.hash(data: bytes + image).map { String(format: "%02x", $0) }.joined()
    let part = MeshPart(vertices: nil, indices: indices, atlas: atlas, cutoff: metadata.alphaCutoff,
                        doubleSided: true, textureRepeat: false)
    return [1, 3].map { Geometry(parts: [part], sha256: sha256, impostor: metadata, samples: $0) }
}

struct Batch {
    let metadata: Fixture.Batches
    let indices: MTLBuffer
    let crowns: MTLBuffer?
    let draws: [Range<Int>]
}

func batch(_ metadata: Fixture.Batches) throws -> Batch {
    let indices = try buffer(Data(contentsOf: directory.appendingPathComponent(metadata.indices)))
    let instances = try Data(contentsOf: directory.appendingPathComponent(metadata.instances))
    guard indices.length % 12 == 0, instances.count / 20 == metadata.instanceCount, instances.count % 20 == 0 else {
        throw BenchError("Inconsistent fixture arrays")
    }
    var start = 0
    var draws: [Range<Int>] = []
    let counts = metadata.drawCounts ?? (instances.isEmpty ? [] : [metadata.instanceCount])
    for count in counts {
        guard count > 0, count <= metadata.instanceCount - start else {
            throw BenchError("Invalid instance draw range")
        }
        draws.append(start..<start + count)
        start += count
    }
    guard start == metadata.instanceCount else { throw BenchError("Instance draw ranges do not account for every plant") }
    return Batch(metadata: metadata, indices: indices, crowns: instances.isEmpty ? nil : try buffer(instances), draws: draws)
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
    var camera = Camera(viewProjection: viewProjection, cutoff: 0)
    if let impostor = mesh.impostor {
        camera.eye = SIMD4(eye[0], eye[1], eye[2], 0)
        camera.center = SIMD4(impostor.center[0], impostor.center[1], impostor.center[2], 0)
        camera.frameWidthM = impostor.frameWidthM
        camera.frames = UInt32(impostor.frames)
        camera.samples = mesh.samples
        camera.hemispheres = UInt32(impostor.hemispheres ?? 1)
    }
    encoder.setDepthStencilState(depthState)
    encoder.setRenderPipelineState(terrainPipeline)
    encoder.setVertexBuffer(terrainVertices, offset: 0, index: 0)
    encoder.setVertexBytes(&camera, length: MemoryLayout<Camera>.stride, index: 2)
    encoder.drawIndexedPrimitives(type: .triangle, indexCount: batch.indices.length / 4, indexType: .uint32,
                                  indexBuffer: batch.indices, indexBufferOffset: 0)
    encoder.setRenderPipelineState(mesh.impostor == nil ? crownPipeline : impostorPipeline)
    encoder.setFrontFacing(.counterClockwise)
    encoder.setVertexBuffer(batch.crowns, offset: 0, index: 1)
    for part in mesh.parts {
        camera.cutoff = part.cutoff
        camera.textureRepeat = part.textureRepeat ? 1 : 0
        encoder.setCullMode(part.doubleSided ? .none : .back)
        encoder.setVertexBuffer(part.vertices, offset: 0, index: 0)
        encoder.setFragmentBytes(&camera, length: MemoryLayout<Camera>.stride, index: 0)
        encoder.setFragmentTexture(part.atlas, index: 0)
        for draw in batch.draws {
            encoder.drawIndexedPrimitives(type: .triangle, indexCount: part.indices.length / 2, indexType: .uint16,
                indexBuffer: part.indices, indexBufferOffset: 0, instanceCount: draw.count,
                baseVertex: 0, baseInstance: draw.lowerBound)
        }
    }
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
var inputs = try urls.flatMap { url -> [(Geometry, String)] in
    if url.pathExtension == "json" {
        return try impostors(url).map { ($0, "\(url.lastPathComponent)-\($0.samples)sample") }
    }
    return [(try foliage(url), url.lastPathComponent)]
}
let captures = ProcessInfo.processInfo.environment["GAM3_METAL_CAPTURES"].map { URL(fileURLWithPath: $0) }
let source = try ProcessInfo.processInfo.environment["GAM3_METAL_REFERENCE"].map { file in
    try foliage(URL(fileURLWithPath: file), reference: true)
}

let densityMatch = fixture.densityViewsSha256 != nil
if densityMatch {
    guard let source, fixture.scenes.count == 2 else { throw BenchError("Density comparison requires a source GLB and two views") }
    let training = fixture.scenes[0]
    let draws = try batch(training.culled), camera = try projection(training)
    func coverage(_ mesh: Geometry) throws -> Int {
        _ = try draw(mesh, draws, camera, training.eye)
        return pixels().reduce(0) { $0 + ($1 >> 24 == 0 ? 0 : 1) }
    }
    let target = try coverage(source)
    guard target > 0 else { throw BenchError("No source silhouette on the calibration camera") }
    for i in inputs.indices {
        var mesh = inputs[i].0
        guard mesh.parts.count == 1 else { throw BenchError("Density candidates must have one cutout material") }
        var low: Float = 0.001, high: Float = 1
        var best = mesh.parts[0].cutoff, error = abs(try coverage(mesh) - target)
        func evaluate(_ cutoff: Float) throws -> Int {
            mesh.parts[0].cutoff = cutoff
            let area = try coverage(mesh), difference = abs(area - target)
            if difference < error { error = difference; best = cutoff }
            return area
        }
        // Include both bounds when the target area is outside the candidate's achievable range.
        _ = try evaluate(low)
        _ = try evaluate(high)
        for _ in 0..<14 {
            let mid = (low + high) / 2
            if try evaluate(mid) > target { low = mid } else { high = mid }
        }
        inputs[i].0.parts[0].cutoff = best
    }
    inputs.append((source, "source-10m"))
    inputs.append((Geometry(parts: [], sha256: "none", impostor: nil, samples: 0), "terrain-only"))
}
let models = inputs.map { $0.0 }

func roiCoverage(_ source: [Bool], _ test: [Bool], _ roi: [Int]) throws -> [String: Any] {
    guard roi.count == 4, roi[0] >= 0, roi[1] >= 0, roi[2] > 0, roi[3] > 0,
          roi[0] <= fixture.width - roi[2], roi[1] <= fixture.height - roi[3] else { throw BenchError("Invalid camera ROI") }
    var sourcePixels = 0, testPixels = 0, shared = 0
    for y in roi[1]..<roi[1] + roi[3] {
        for x in roi[0]..<roi[0] + roi[2] {
            let i = y * fixture.width + x
            if source[i] { sourcePixels += 1 }
            if test[i] { testPixels += 1 }
            if source[i] && test[i] { shared += 1 }
        }
    }
    let union = sourcePixels + testPixels - shared
    return ["sourcePixels": sourcePixels, "testPixels": testPixels, "intersection": shared,
            "iou": union == 0 ? 1 : Double(shared) / Double(union)]
}

func overlap(_ a: [Bool], _ b: [Bool]) -> Double {
    var shared = 0, occupied = 0
    for (x, y) in zip(a, b) {
        if x && y { shared += 1 }
        if x || y { occupied += 1 }
    }
    return occupied == 0 ? 1 : Double(shared) / Double(occupied)
}

let repeatCount = 36, warmup = 6
var scenes: [[String: Any]] = []
for (sceneIndex, scene) in fixture.scenes.enumerated() {
    let view = try projection(scene)
    var batches = try [batch(scene.all), batch(scene.culled)]
    if let subcells = scene.subcells { batches.append(try batch(subcells)) }
    let cullingModes = ["none", "cell", "subcell"]
    let timedBatches = densityMatch ? Array(batches.indices.dropFirst()) : Array(batches.indices)
    let cases = models.indices.flatMap { model in timedBatches.map { (model, $0) } }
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
    var sourceMask: [Bool]?
    if let source {
        _ = try draw(source, batches[0], view, scene.eye)
        let all = pixels()
        _ = try draw(source, batches[1], view, scene.eye)
        let culled = pixels()
        guard all == culled, all.contains(where: { $0 >> 24 != 0 }) else {
            throw BenchError("No source foliage coverage or source pixels changed with culling in \(scene.name)")
        }
        if let captures { try capture(culled, captures.appendingPathComponent("view-\(sceneIndex)-source.png")) }
        sourceMask = all.map { $0 >> 24 != 0 }
    }
    for model in models.indices {
        _ = try draw(models[model], batches[0], view, scene.eye)
        let all = pixels()
        for index in batches.indices.dropFirst() {
            _ = try draw(models[model], batches[index], view, scene.eye)
            let culled = pixels()
            let changed = zip(all, culled).filter { $0 != $1 }.count
            guard changed == 0 else {
                throw BenchError("\(changed) pixels changed with \(cullingModes[index]) culling in \(scene.name)")
            }
            if let captures, index == batches.count - 1 {
                let file = captures.appendingPathComponent("view-\(sceneIndex)-model-\(model).png")
                try capture(culled, file)
            }
        }
        let mask = all.map { $0 >> 24 != 0 }
        let foliagePixels = mask.filter { $0 }.count
        guard densityMatch || foliagePixels > 0 || scene.subcells != nil else {
            throw BenchError("No foliage coverage in \(scene.name)")
        }
        if model == 0 { referenceMask = mask }
        let coverage = overlap(referenceMask, mask)
        let sourceCoverage = sourceMask.map { overlap($0, mask) }
        for (position, index) in timedBatches.enumerated() {
            let batch = batches[index]
            let samples = observations[model * timedBatches.count + position]
            let times = samples.sorted()
            let median = (times[(times.count - 1) / 2] + times[times.count / 2]) / 2
            let p95 = times[Int(ceil(Double(times.count) * 0.95)) - 1]
            let triangles = models[model].triangles * batch.metadata.instanceCount
            var result: [String: Any] = ["proxy": inputs[model].1, "modelSha256": models[model].sha256,
                "culled": index != 0, "foliagePixels": foliagePixels, "coverageIoU": coverage,
                "children": batch.metadata.children, "instances": batch.metadata.instanceCount,
                "terrainTriangles": batch.indices.length / 12, "instanceTriangles": triangles,
                "gpuMs": samples, "medianGpuMs": median, "p95GpuMs": p95]
            if scene.subcells != nil {
                result["culling"] = cullingModes[index]
                result["foliageDraws"] = batch.draws.count * models[model].parts.count
            }
            if densityMatch, let roi = scene.roi, let sourceMask {
                let parts = models[model].parts
                result["roiCoverage"] = try roiCoverage(sourceMask, mask, roi)
                result["alphaCutoffs"] = parts.map { $0.cutoff }
                result["meshBufferBytes"] = parts.reduce(0) { $0 + ($1.vertices?.allocatedSize ?? 0) + $1.indices.allocatedSize }
                if let atlasSource = models[model].impostor?.sourceSha256 { result["atlasSourceSha256"] = atlasSource }
                result["textureBytes"] = parts.reduce(0) { $0 + $1.atlas.allocatedSize }
                result["renderTargetBytes"] = color.allocatedSize + depth.allocatedSize
                result["terrainVertexBytes"] = terrainVertices.allocatedSize
                result["terrainIndexBytes"] = batch.indices.allocatedSize
                result["instanceBufferBytes"] = batch.crowns?.allocatedSize ?? 0
                result["detailCells"] = batch.metadata.detailCells
            }
            if let sourceCoverage { result["sourceCoverageIoU"] = sourceCoverage }
            if fixture.workload == "horizon" {
                result["canopyPixels"] = foliagePixels
                result["crowns"] = batch.metadata.instanceCount
                result["crownTriangles"] = triangles
            }
            outputs.append(result)
        }
    }
    var sceneReport: [String: Any] = ["name": scene.name, "cases": outputs]
    if densityMatch {
        sceneReport["role"] = sceneIndex == 0 ? "calibration" : "held-out"
        sceneReport["eye"] = scene.eye
        sceneReport["target"] = scene.target
        sceneReport["roi"] = scene.roi
        sceneReport["ownedHorizonCells"] = scene.all.children
        sceneReport["ownedHorizonCrowns"] = scene.all.instanceCount
        sceneReport["ownedDetailCells"] = scene.all.detailCells
    }
    if let sourceMask { sceneReport["sourceFoliagePixels"] = sourceMask.filter { $0 }.count }
    scenes.append(sceneReport)
}

var report: [String: Any] = ["device": device.name, "size": [fixture.width, fixture.height], "workload": fixture.workload,
    "inputSha256": fixture.inputSha256, "cullingPixelsChanged": 0, "scenes": scenes]
if let hash = fixture.densityViewsSha256 {
    report["workload"] = "density-matched-horizon"
    report["densityViewsSha256"] = hash
    report["fovY"] = fixture.fovY
    report["near"] = fixture.near
    report["far"] = fixture.far
} else if fixture.workload == "horizon" { report["horizonInputSha256"] = fixture.inputSha256 }
if let source {
    report["sourceMeshSha256"] = source.sha256
    report["sourceMeshTriangles"] = source.triangles
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]))
