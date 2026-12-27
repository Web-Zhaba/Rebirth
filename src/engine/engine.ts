import { buildView, clampState, defaultCamera, rayDir, type CameraState, type CameraView } from "./camera/camera";
import { pickGround } from "./camera/pick";
import { transformPoint } from "./camera/projection";
import { FrameUniforms, type Highlight } from "./frame/frameUniforms";
import { motionTime, nightLight, renderScale } from "../map/graphicsSettings";
import { cameraFov } from "../map/userSettings";
import { HiZ } from "./frame/hiz";
import { enuAt, geodeticToEcef, sub, type Geodetic, type Vec3 } from "./geo/ellipsoid";
import { DEPTH_FORMAT, fitCanvas, initGpu, SAMPLE_COUNT, type Gpu, type RenderTarget } from "./gpu/device";
import { GpuTimer } from "./gpu/timer";
import { FrameCompletion } from "./frame/frameCompletion";
import { OverlayRaster } from "./overlay/overlayRaster";
import { ShadowMap } from "./shadow/shadowMap";
import { Sky } from "./sky/sky";
import { moonAt, type CelestialFrame } from "./sky/astronomy";
import type { WeatherGpu } from "./sky/weather";
import { EXAGGERATION, Terrain } from "./terrain/terrain";

// The engine on one canvas: device, the main pass with MSAA and one reversed-Z depth
// buffer, terrain, sky and whatever else registers to draw, plus the camera questions the game asks (pick, project).
// Content kinds add themselves as Drawables.

// How long the canvas's CSS size has to hold before the MSAA targets are rebuilt for it: a window drag changes it on
// every frame, and the targets of one size are tens of megabytes.
const RESIZE_SETTLE_MS = 120;

// Keep CPU and GPU work overlapping, but stop feeding a backed-up queue. With uncapped
// presentation, dozens of stale camera poses can otherwise queue up behind one slow frame.
const MAX_FRAMES_IN_FLIGHT = 8;

export interface Drawable {
  occluder?: boolean; // drawn before the Hi-Z build (terrain-like solid geometry that hides what lies behind it)
  depthVersion?: number; // occluder geometry revision for the same view. Omit for always-changing depth.
  transparent?: boolean; // blended without depth writes: drawn after the sky, which would otherwise paint over it
  update?(view: CameraView, engine: Engine): void;
  compute?(encoder: GPUCommandEncoder): void; // GPU work the draw depends on (culling, scatter), before the main pass
  draw(pass: GPURenderPassEncoder): void;
  drawAfterHiZ?(pass: GPURenderPassEncoder): void; // non-occluder geometry drawn after Hi-Z culling inside the main pass
  drawShadow?(pass: GPURenderPassEncoder, shadow: ShadowMap): void; // casts into the shadow cascade being drawn (depth only)
  shadowVersion?: number; // changes whenever what drawShadow draws changed (the cascades are re-rendered then)
  afterSubmit?(): void; // the frame's commands are on the queue (timer read-backs)
  wantsHiZ?(): boolean; // its compute tests against the occluders' depth pyramid this frame (asked after update)
}

export type { FrameSample } from "./frame/frameCompletion";
import type { FrameSample } from "./frame/frameCompletion";

export interface Light {
  sun: Vec3; // unit ECEF direction towards the sun
  intensity: number;
  sky?: CelestialFrame;
}

// Mid-morning sun, fixed relative to the camera target: south-east and 35 deg up. Lighting from the game clock
// replaces it.
export const SUN_INTENSITY = 2.2;

export function defaultLight(s: CameraState): Light {
  const az = (120 * Math.PI) / 180;
  const el = (35 * Math.PI) / 180;
  const e = enuAt(s.lat, s.lng);
  const ce = Math.cos(el);
  return { sun: [0, 1, 2].map((i) => e.east[i] * Math.sin(az) * ce + e.north[i] * Math.cos(az) * ce + e.up[i] * Math.sin(el)) as Vec3, intensity: SUN_INTENSITY };
}

export class Engine {
  readonly state: CameraState = defaultCamera();
  view: CameraView | null = null;
  readonly target: RenderTarget;
  readonly terrain: Terrain;
  readonly overlay: OverlayRaster;
  readonly frameU: FrameUniforms;
  readonly timer: GpuTimer | null;
  readonly drawables: Drawable[] = [];
  readonly hiz: HiZ;
  readonly shadow: ShadowMap;
  light: (s: CameraState) => Light = defaultLight;
  lodTint = false;
  // The canvas's size in CSS px, kept by a ResizeObserver. Asking the canvas for it (clientWidth) forces the page's
  // style and layout to be worked out on the spot, and a frame asked a dozen times: after any change of the interface
  // (the clock, a label that moved) the first asker paid for a whole layout, in the middle of the frame.
  width = 1;
  height = 1;
  highlight: Highlight | null = null; // a class of ground tinted for a tool (frame/frameUniforms.ts HIGHLIGHT)
  meadowWind = 0; // normalized visual wind strength
  private readonly sky: Sky;
  private readonly completion = new FrameCompletion();
  private readonly beforeFrameListeners = new Set<(now: number) => void>();
  private readonly gpuListeners = new Set<(ms: number) => void>();
  private color: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private snapHeight = true;
  private resizeAt = 0; // when the canvas's CSS size last changed: the MSAA targets wait for it to settle
  private prevNow = 0;
  private framesInFlight = 0;
  private readonly frameFinished = () => { this.framesInFlight--; };
  private running = false;
  private raf: number | null = null;
  private readonly resizeObserver: ResizeObserver;
  private lost = false;

  static async create(canvas: HTMLCanvasElement, samples: number = SAMPLE_COUNT): Promise<Engine> {
    const gpu = await initGpu(canvas);
    try {
      return new Engine(canvas, gpu, samples);
    } catch (e) {
      gpu.context.unconfigure();
      gpu.device.destroy();
      throw e;
    }
  }

  private constructor(
    readonly canvas: HTMLCanvasElement,
    readonly gpu: Gpu,
    samples: number = SAMPLE_COUNT, // MSAA of the main pass: the player's choice (map/graphicsSettings.ts)
  ) {
    const { device, format } = gpu;
    // WebGPU makes multisampled textures at four samples only (the other count is 1, no antialiasing): a stored value
    // from anywhere else would be a validation error, and a frame that fails validation is a black canvas.
    this.target = { format, depthFormat: DEPTH_FORMAT, sampleCount: samples >= 4 ? 4 : 1 };
    this.shadow = new ShadowMap(device);
    this.frameU = new FrameUniforms(device, this.shadow);
    this.overlay = new OverlayRaster(device);
    this.terrain = new Terrain(device, this.target, this.frameU.layout, device.limits.maxTextureArrayLayers, this.overlay);
    this.sky = new Sky(device, this.target, this.frameU.layout);
    this.hiz = new HiZ(device, this.target.sampleCount);
    this.timer = gpu.timestamps ? new GpuTimer(device, true) : null;
    if (this.timer) this.timer.onSample = (ms) => this.gpuListeners.forEach((f) => f(ms));
    this.width = Math.max(1, canvas.clientWidth);
    this.height = Math.max(1, canvas.clientHeight);
    // A resize is seen after the frame's layout, before it is painted: drawn again at once, the canvas never shows a
    // frame stretched to its new size.
    this.resizeObserver = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1].contentRect;
      const w = Math.max(1, Math.round(box.width));
      const h = Math.max(1, Math.round(box.height));
      if (w === this.width && h === this.height) return;
      this.width = w;
      this.height = h;
      this.resizeAt = performance.now();
      if (this.running) this.frame(this.resizeAt);
    });
    this.resizeObserver.observe(canvas);
    // Do not continue encoding into an invalid device or enqueue new work from frame listeners.
    void device.lost.then(() => this.shutdown());
  }

  get device(): GPUDevice {
    return this.gpu.device;
  }

  get weather(): WeatherGpu {
    return this.frameU.weather;
  }

  start(): void {
    if (this.running || this.lost) return;
    this.running = true;
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  // A lost engine cannot be restarted. The host offers a document reload instead of mounting
  // a second renderer (and a second set of game input, sim and effect subscriptions).
  shutdown(): void {
    if (this.lost) return;
    this.lost = true;
    this.stop();
    this.resizeObserver.disconnect();
    this.beforeFrameListeners.clear();
    this.completion.clear();
    this.gpuListeners.clear();
    if (this.timer) this.timer.onSample = null;
    this.gpu.context.unconfigure();
    this.color?.destroy();
    this.depth?.destroy();
  }

  // The camera jumped far: take the ground height under the new target at once instead of easing to it.
  snapToGround(): void {
    this.snapHeight = true;
  }

  onFrame(cb: (s: FrameSample) => void): () => void {
    return this.completion.onFrame(cb);
  }

  // User-facing camera events, markers and label placement finish before timing observers run.
  onAfterDraw(cb: () => void): () => void {
    return this.completion.onAfterDraw(cb);
  }

  // Called at the start of every frame with the timestamp, before the camera state is read (input smoothing, flights).
  onBeforeFrame(cb: (now: number) => void): () => void {
    this.beforeFrameListeners.add(cb);
    return () => this.beforeFrameListeners.delete(cb);
  }

  onGpu(cb: (ms: number) => void): () => void {
    this.gpuListeners.add(cb);
    return () => this.gpuListeners.delete(cb);
  }

  private readonly extraWrites = () => this.timer?.extraPassWrites();

  groundAt = (lat: number, lng: number): number | null => this.terrain.groundAt(lat, lng);
  groundZoomAt = (lat: number, lng: number): number => this.terrain.groundZoomAt(lat, lng);
  get groundVersion(): number {
    return this.terrain.groundVersion;
  }

  // Ground metres per CSS px at the camera target (the scale a web map's zoom implies: view/view.ts mppAtZoom).
  metersPerPixel(): number {
    const s = this.state;
    return (2 * s.distance * Math.tan((s.fovY * Math.PI) / 360)) / this.height;
  }

  // Whether the drawn ground hides a point (h as drawn) from the eye: the ray towards it meets the ground first. The last
  // stretch before the point is not tested, so a point on a slope is not hidden by the slope it stands on.
  behindTerrain(lat: number, lng: number, h: number): boolean {
    const v = this.view;
    if (!v) return false;
    const d = sub(geodeticToEcef(lat, lng, h), v.eye);
    const len = Math.hypot(d[0], d[1], d[2]);
    const stop = len - Math.max(20, 0.02 * len);
    if (stop <= 0) return false;
    const hit = pickGround(v.eye, [d[0] / len, d[1] / len, d[2] / len], this.groundAt, stop);
    if (!hit) return false;
    const q = sub(geodeticToEcef(hit.lat, hit.lng, hit.h), v.eye);
    return Math.hypot(q[0], q[1], q[2]) < stop;
  }

  // Ground under a CSS pixel of the canvas, or null for sky.
  pick(x: number, y: number): Geodetic | null {
    const v = this.view;
    if (!v) return null;
    const nx = (x / this.width) * 2 - 1;
    const ny = 1 - (y / this.height) * 2;
    return pickGround(v.eye, rayDir(v, nx, ny), this.groundAt);
  }

  // CSS pixel of a point on the planet (h as drawn), or null when it is behind the camera.
  project(lat: number, lng: number, h: number): [number, number] | null {
    const v = this.view;
    if (!v) return null;
    const [x, y, , w] = transformPoint(v.viewProj, sub(geodeticToEcef(lat, lng, h), v.eye));
    if (w <= 0) return null;
    return [((x / w + 1) / 2) * this.width, ((1 - y / w) / 2) * this.height];
  }

  private frame(now: number): void {
    // The animation loop already scheduled the next tick. Read the latest input there, without
    // blocking the main thread or running simulation-linked callbacks for an undrawn frame.
    if (this.framesInFlight >= MAX_FRAMES_IN_FLIGHT) { this.completion.skipBusyFrame(); return; }
    const t0 = performance.now();
    for (const f of [...this.beforeFrameListeners]) f(now);
    const { device, context } = this.gpu;
    const canvas = this.canvas;
    // A window drag changes the canvas size on every frame, and the two MSAA targets of that size are not cheap to make:
    // until the size has settled the canvas keeps its backing size and the browser stretches the last frame, then the
    // new targets are made once. A single change (fullscreen, a rotated phone) shows sharp a settle later.
    const placeholder = this.depth !== null && (this.depth.width <= 1 || this.depth.height <= 1); // mounted before layout
    const settled = !this.depth || placeholder || now - this.resizeAt >= RESIZE_SETTLE_MS;
    if ((settled && fitCanvas(canvas, this.width, this.height, renderScale.peek(), device.limits.maxTextureDimension2D)) || !this.depth) {
      this.color?.destroy();
      this.depth?.destroy();
      const size = [canvas.width, canvas.height];
      const samples = this.target.sampleCount;
      // Without antialiasing the main pass draws into the canvas itself: there is nothing to resolve.
      this.color = samples > 1 ? device.createTexture({ label: "msaa color", size, format: this.target.format, sampleCount: samples, usage: GPUTextureUsage.RENDER_ATTACHMENT }) : null;
      this.depth = device.createTexture({ label: "depth", size, format: DEPTH_FORMAT, sampleCount: samples, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      this.hiz.fit(this.depth); // before the drawables' updates read its size
    }
    const s = this.state;
    // The target rides on the drawn ground; heights that arrive while streaming ease in instead of jumping.
    const g = s.eyeAnchor ? null : this.terrain.groundAt(s.lat, s.lng);
    if (g !== null) {
      s.h = this.snapHeight || Math.abs(g - s.h) > 0.2 * s.distance ? g : s.h + (g - s.h) * 0.2;
      this.snapHeight = false;
    }
    if (!s.eyeAnchor) s.fovY = cameraFov.peek();
    clampState(s);
    const view = buildView(s, this.width, this.height, this.groundAt);
    this.view = view;
    const times = this.timer?.passWrites();
    this.overlay.update(s, this.metersPerPixel(), times && this.extraWrites);
    const light = this.light(s);
    this.sky.write(view.eye, light.sky);
    this.shadow.fit(view, light.sun);
    this.terrain.casterReach = this.shadow.reach;
    this.terrain.update(view);
    for (const d of this.drawables) d.update?.(view, this);
    const t = this.terrain;
    const casters = [t.groundVersion, t.stats.selectionHash, t.stats.nodes, ...this.drawables.map((d) => d.shadowVersion ?? 0)];
    const cast = this.shadow.update(view, light.sun, casters);
    this.frameU.write(view, {
      sun: light.sun, sunIntensity: light.intensity, exaggeration: EXAGGERATION, lodTint: this.lodTint,
      time: motionTime(), highlight: this.highlight, nightLift: nightLight.value,
      meadowWind: this.meadowWind, moon: light.sky && moonAt(light.sky, view.eye),
    }, cast);

    const encoder = device.createCommandEncoder({ label: "frame" });
    // The timer spans the shadow passes (when they run), the occluders and the main pass.
    const begin = times && { querySet: times.querySet, beginningOfPassWriteIndex: times.beginningOfPassWriteIndex };
    // The sun's shadow cascades first, those whose inputs changed: every receiver below
    // samples them. The forest casts the instances its scatter made last frame (scene/forest.ts drawShadow).
    cast.forEach((i, n) => {
      const shadowPass = this.shadow.beginPass(encoder, i, n === 0 ? begin : undefined);
      shadowPass.setBindGroup(0, this.frameU.castBindGroup(i));
      this.terrain.drawShadow(shadowPass, this.shadow);
      for (const d of this.drawables) d.drawShadow?.(shadowPass, this.shadow);
      shadowPass.end();
    });
    // Occluders first, then the Hi-Z of their depth, the GPU culling passes that test against it, and everything else
    // on top of the same colour and depth.
    // With antialiasing on, the pass draws into the multisampled colour and resolves into the canvas; off, it draws
    // straight into the canvas, which the first pass clears and the main one loads.
    const display = context.getCurrentTexture().createView();
    const colorView = this.color ? this.color.createView() : display;
    const depthView = this.depth.createView();
    const occluders = encoder.beginRenderPass({
      label: "occluders",
      colorAttachments: [{ view: colorView, clearValue: [0, 0, 0, 1], loadOp: "clear", storeOp: "store" }],
      depthStencilAttachment: { view: depthView, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },
      timestampWrites: cast.length ? undefined : begin,
    });
    occluders.setBindGroup(0, this.frameU.bindGroup);
    this.terrain.draw(occluders);
    for (const d of this.drawables) if (d.occluder) d.draw(occluders);
    occluders.end();
    // The pyramid is a compute pass over every level of the depth: built only for a frame something culls against it.
    if (this.drawables.some((d) => d.wantsHiZ?.())) this.hiz.build(encoder, this.depth);
    for (const d of this.drawables) d.compute?.(encoder);
    const colorAttachment: GPURenderPassColorAttachment = this.color
      ? { view: colorView, resolveTarget: display, loadOp: "load", storeOp: "discard" }
      : { view: colorView, loadOp: "load", storeOp: "store" };
    const pass = encoder.beginRenderPass({
      label: "main",
      colorAttachments: [colorAttachment],
      depthStencilAttachment: { view: depthView, depthLoadOp: "load", depthStoreOp: "discard" },
      timestampWrites: times && { querySet: times.querySet, endOfPassWriteIndex: times.endOfPassWriteIndex },
    });
    pass.setBindGroup(0, this.frameU.bindGroup);
    for (const d of this.drawables) {
      if (!d.occluder && !d.transparent) d.draw(pass);
      else if (d.occluder) d.drawAfterHiZ?.(pass);
    }
    this.sky.draw(pass); // only pixels nothing solid covered pay for the sky
    for (const d of this.drawables) if (d.transparent) d.draw(pass);
    pass.end();
    this.timer?.resolveInto(encoder);
    device.queue.submit([encoder.finish()]);
    this.framesInFlight++;
    device.queue.onSubmittedWorkDone().then(this.frameFinished, this.frameFinished);
    this.timer?.afterSubmit();
    for (const d of this.drawables) d.afterSubmit?.();

    const interval = this.prevNow ? now - this.prevNow : 0;
    this.prevNow = now;
    this.completion.finish(t0, now, interval);
  }
}
