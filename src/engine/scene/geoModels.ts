import { frustumPlanes, sphereInView } from "../camera/frustum";
import type { Drawable, Engine } from "../engine";
import { dot, enuAt, geodeticToEcef, sub, type Vec3 } from "../geo/ellipsoid";
import { createShader } from "../gpu/wgsl";
import { SHADOW_DEPTH, type ShadowMap } from "../shadow/shadowMap";
import "../frame/frameUniforms";
import "../sky/atmosphere";
import shader from "./geoModels.wgsl?raw";

interface GeoModel {
  lat: number;
  lng: number;
  mesh: { positions: number[]; normals: number[]; colors: number[]; indices: number[] };
}

export function createGeoModels(engine: Engine, models: GeoModel[]): Drawable {
  const { device, target } = engine;
  const vertices: number[] = [], indices: number[] = [];
  const sites = models.map(({ lat, lng, mesh }) => {
    const { east, north, up } = enuAt(lat, lng);
    const first = indices.length, vertex = vertices.length / 9;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const px = mesh.positions[i], py = mesh.positions[i + 1], pz = mesh.positions[i + 2];
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
      // Rotate offsets and normals to ECEF once. The per-frame attribute only moves this rigid mesh.
      for (const values of [mesh.positions, mesh.normals]) for (let j = 0; j < 3; j++) {
        vertices.push(east[j] * values[i] + north[j] * values[i + 1] + up[j] * values[i + 2]);
      }
      vertices.push(mesh.colors[i], mesh.colors[i + 1], mesh.colors[i + 2]);
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    let r2 = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const dx = mesh.positions[i] - cx, dy = mesh.positions[i + 1] - cy, dz = mesh.positions[i + 2] - cz;
      r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
    }
    const centerOffset: Vec3 = [
      east[0] * cx + north[0] * cy + up[0] * cz,
      east[1] * cx + north[1] * cy + up[1] * cz,
      east[2] * cx + north[2] * cy + up[2] * cz,
    ];
    for (const index of mesh.indices) indices.push(vertex + index);
    return {
      lat, lng, up, origin: geodeticToEcef(lat, lng), centerOffset, radius: Math.sqrt(r2),
      first, count: mesh.indices.length, visible: false, worldCenter: geodeticToEcef(lat, lng),
    };
  });
  const upload = (label: string, data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: GPUBufferUsageFlags) => {
    const buffer = device.createBuffer({ label, size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const positions = upload("geographic models", Float32Array.from(vertices), GPUBufferUsage.VERTEX);
  const elements = upload("geographic indices", Uint32Array.from(indices), GPUBufferUsage.INDEX);
  // Instance layout: origin rel (3) + up (3) = 24 bytes
  const transforms = new Float32Array(sites.length * 6);
  sites.forEach((s, i) => transforms.set(s.up, i * 6 + 3));
  const instances = upload("geographic origins", transforms, GPUBufferUsage.VERTEX);
  const module = createShader(device, "geographic models", shader);
  const layout = device.createPipelineLayout({ bindGroupLayouts: [engine.frameU.layout] });
  const vertexBuffers: GPUVertexBufferLayout[] = [
    { arrayStride: 36, attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" },
      { shaderLocation: 2, offset: 24, format: "float32x3" },
    ] },
    { arrayStride: 24, stepMode: "instance", attributes: [
      { shaderLocation: 3, offset: 0, format: "float32x3" },
      { shaderLocation: 4, offset: 12, format: "float32x3" },
    ] },
  ];
  const pipeline = device.createRenderPipeline({
    label: "geographic models",
    layout,
    vertex: { module, entryPoint: "vs", buffers: vertexBuffers },
    fragment: { module, entryPoint: "fs", targets: [{ format: target.format }] },
    primitive: { topology: "triangle-list" },
    depthStencil: { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater-equal" },
    multisample: { count: target.sampleCount },
  });
  const shadowPipe = device.createRenderPipeline({
    label: "geographic models shadow",
    layout,
    vertex: { module, entryPoint: "shadowVs", buffers: vertexBuffers },
    primitive: { topology: "triangle-list" },
    depthStencil: SHADOW_DEPTH,
  });
  return {
    occluder: true,
    // These meshes are static and follow the terrain height pages.
    get depthVersion() { return engine.terrain.groundVersion; },
    get shadowVersion() { return engine.terrain.groundVersion; },
    update(view) {
      const planes = frustumPlanes(view);
      let anyVisible = false;
      for (const [i, site] of sites.entries()) {
        const relative = sub(site.origin, view.eye);
        // Never magnify a site's model onto the visible hemisphere from behind the globe.
        if (dot(relative, site.up) >= 0) {
          site.visible = false;
          continue;
        }
        const h = engine.groundAt(site.lat, site.lng) ?? 0;
        const ground: Vec3 = [relative[0] + h * site.up[0], relative[1] + h * site.up[1], relative[2] + h * site.up[2]];
        const centerRel: Vec3 = [
          ground[0] + site.centerOffset[0],
          ground[1] + site.centerOffset[1],
          ground[2] + site.centerOffset[2],
        ];
        site.visible = sphereInView(planes, centerRel, site.radius);
        if (!site.visible) continue;
        site.worldCenter = [
          site.origin[0] + h * site.up[0] + site.centerOffset[0],
          site.origin[1] + h * site.up[1] + site.centerOffset[1],
          site.origin[2] + h * site.up[2] + site.centerOffset[2],
        ];
        transforms.set(ground, i * 6);
        anyVisible = true;
      }
      if (anyVisible) device.queue.writeBuffer(instances, 0, transforms);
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
    drawShadow(pass, shadow: ShadowMap) {
      let bound = false;
      for (let i = 0; i < sites.length; i++) {
        const site = sites[i];
        if (!site.visible || !shadow.covers(site.worldCenter, site.radius)) continue;
        if (!bound) {
          pass.setPipeline(shadowPipe);
          pass.setVertexBuffer(0, positions);
          pass.setVertexBuffer(1, instances);
          pass.setIndexBuffer(elements, "uint32");
          bound = true;
        }
        pass.drawIndexed(site.count, 1, site.first, 0, i);
      }
    },
  };
}
