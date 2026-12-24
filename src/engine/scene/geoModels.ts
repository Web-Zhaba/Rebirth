import type { Drawable, Engine } from "../engine";
import { dot, enuAt, geodeticToEcef, sub, type Vec3 } from "../geo/ellipsoid";
import { createShader } from "../gpu/wgsl";
import shader from "./geoModels.wgsl?raw";

interface GeoModel {
  lat: number;
  lng: number;
  mesh: { positions: number[]; normals: number[]; colors: number[]; indices: number[] };
}

export function createGeoModels(engine: Engine, models: GeoModel[]): Drawable {
  const { device, target } = engine;
  const vertices: number[] = [], indices: number[] = [];
  const sites = models.map(({lat, lng, mesh}) => {
    const { east, north, up } = enuAt(lat, lng);
    const first = indices.length, vertex = vertices.length / 9;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      // Rotate offsets and normals to ECEF once. The per-frame attribute only moves this rigid mesh.
      for (const values of [mesh.positions, mesh.normals]) for (let j = 0; j < 3; j++) {
        vertices.push(east[j] * values[i] + north[j] * values[i + 1] + up[j] * values[i + 2]);
      }
      vertices.push(mesh.colors[i], mesh.colors[i + 1], mesh.colors[i + 2]);
    }
    for (const index of mesh.indices) indices.push(vertex + index);
    return { lat, lng, up, origin: geodeticToEcef(lat, lng), first, count: mesh.indices.length, visible: false };
  });
  const upload = (label: string, data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: GPUBufferUsageFlags) => {
    const buffer = device.createBuffer({ label, size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const positions = upload("geographic models", Float32Array.from(vertices), GPUBufferUsage.VERTEX);
  const elements = upload("geographic indices", Uint32Array.from(indices), GPUBufferUsage.INDEX);
  const transforms = new Float32Array(sites.length * 3);
  const instances = upload("geographic origins", transforms, GPUBufferUsage.VERTEX);
  const module = createShader(device, "geographic models", shader);
  const pipeline = device.createRenderPipeline({
    label: "geographic models",
    layout: device.createPipelineLayout({ bindGroupLayouts: [engine.frameU.layout] }),
    vertex: { module, entryPoint: "vs", buffers: [
      { arrayStride: 36, attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x3" },
      ] },
      { arrayStride: 12, stepMode: "instance", attributes: [{ shaderLocation: 3, offset: 0, format: "float32x3" }] },
    ] },
    fragment: { module, entryPoint: "fs", targets: [{ format: target.format }] },
    primitive: { topology: "triangle-list" },
    depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater-equal" },
    multisample: { count: target.sampleCount },
  });
  return {
    occluder: true,
    // These meshes are static and follow the terrain height pages.
    get depthVersion() { return engine.terrain.groundVersion; },
    update(view) {
      for (const [i, site] of sites.entries()) {
        const relative = sub(site.origin, view.eye);
        // Never magnify a site's model onto the visible hemisphere from behind the globe.
        site.visible = dot(relative, site.up) < 0;
        if (!site.visible) continue;
        const h = engine.groundAt(site.lat, site.lng) ?? 0;
        const ground: Vec3 = [relative[0] + h * site.up[0], relative[1] + h * site.up[1], relative[2] + h * site.up[2]];
        transforms.set(ground, i * 3);
      }
      device.queue.writeBuffer(instances, 0, transforms);
    },
    draw(pass) {
      pass.setPipeline(pipeline);
      pass.setVertexBuffer(0, positions);
      pass.setVertexBuffer(1, instances);
      pass.setIndexBuffer(elements, "uint32");
      sites.forEach((site, i) => {
        if (site.visible) pass.drawIndexed(site.count, 1, site.first, 0, i);
      });
    },
  };
}
