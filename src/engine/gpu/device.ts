// WebGPU device and canvas (WebGPU only). Optional features are requested only when the
// adapter has them; callers check `features` instead of assuming.

export interface Gpu {
  adapter: GPUAdapter;
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  timestamps: boolean;
  info: string;
}

export const DEPTH_FORMAT: GPUTextureFormat = "depth32float";
export const SAMPLE_COUNT = 4; // MSAA: tree/impostor edges use alpha-to-coverage later, and terrain silhouettes need it now

// What every pipeline of the main pass must agree on.
export interface RenderTarget {
  format: GPUTextureFormat;
  depthFormat: GPUTextureFormat;
  sampleCount: number;
}

export class WebGpuUnavailable extends Error {}

export async function initGpu(canvas: HTMLCanvasElement, wantLayers = 512): Promise<Gpu> {
  if (!navigator.gpu) throw new WebGpuUnavailable("WebGPU is not available in this browser");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new WebGpuUnavailable("No WebGPU adapter");
  const timestamps = adapter.features.has("timestamp-query");
  const requiredFeatures: GPUFeatureName[] = timestamps ? ["timestamp-query"] : [];
  const device = await adapter.requestDevice({
    label: "engine",
    requiredFeatures,
    requiredLimits: {
      // Height page pool: more layers mean fewer evictions on wide views. 256 is the guaranteed minimum.
      maxTextureArrayLayers: Math.min(wantLayers, adapter.limits.maxTextureArrayLayers),
      maxStorageBufferBindingSize: Math.min(256 * 1024 * 1024, adapter.limits.maxStorageBufferBindingSize),
      maxBufferSize: Math.min(256 * 1024 * 1024, adapter.limits.maxBufferSize),
    },
  });
  device.addEventListener("uncapturederror", (e) => {
    console.error("[engine] WebGPU error:", (e as GPUUncapturedErrorEvent).error.message);
  });
  void device.lost.then((l) => console.error("[engine] device lost:", l.reason, l.message));
  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  try {
    if (!context) throw new WebGpuUnavailable("Canvas has no webgpu context");
    context.configure({ device, format, alphaMode: "opaque" });
  } catch (e) {
    context?.unconfigure();
    device.destroy();
    throw e;
  }
  const i = adapter.info;
  return { adapter, device, context: context!, format, timestamps, info: [i.vendor, i.architecture, i.description].filter(Boolean).join(" ") };
}

// Size the drawing buffer from CSS dimensions, devicePixelRatio and render scale. Return true if it changed.
// The engine supplies CSS dimensions from its ResizeObserver to avoid forcing layout every frame.
export function fitCanvas(canvas: HTMLCanvasElement, cssWidth = canvas.clientWidth, cssHeight = canvas.clientHeight, scale = 1, maxDimension = 8192): boolean {
  const requestedScale = (window.devicePixelRatio || 1) * scale;
  // Canvas, resolved colour, MSAA colour/depth and Hi-Z must fit the same actual device limit.
  // Cap the common pixel density, not each dimension separately (which stretches the camera projection).
  const limit = Math.max(1, Math.floor(maxDimension));
  const pixelsPerCssPixel = Math.min(requestedScale, limit / Math.max(1, cssWidth, cssHeight));
  const w = Math.min(limit, Math.max(1, Math.round(cssWidth * pixelsPerCssPixel)));
  const h = Math.min(limit, Math.max(1, Math.round(cssHeight * pixelsPerCssPixel)));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  return true;
}
