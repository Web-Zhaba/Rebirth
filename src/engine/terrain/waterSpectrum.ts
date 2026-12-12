// Integer wave vectors make the slope field periodic on all three ECEF axes. The phases of the individual waves
// are independent, and slope energy falls with frequency so the volume has broad crests as well as small ripples.
const WAVES = [
  [2, 1, 1], [-1, 2, 1], [1, -1, 2], [1, 2, -1], [2, -1, -1], [1, 1, 2],
  [1, 3, 0], [-3, 0, 1], [0, 1, 3], [2, -3, 2], [3, 2, -2], [-2, 2, 3],
  [4, 1, -2], [-2, 4, 1], [1, -2, 4], [3, -4, -1], [-1, 3, 4], [4, 1, 3],
  [5, -1, 0], [0, 5, -1], [-1, 0, 5], [2, -5, 3], [5, 3, -2], [3, 2, 5],
] as const;
const SIZE = 32;
const TAU = 2 * Math.PI;

function makeField(): Float32Array {
  const field = new Float32Array(SIZE ** 3 * 4);
  const height = new Float32Array(SIZE);
  const slope = new Float32Array(SIZE);
  for (const [i, [kx, ky, kz]] of WAVES.entries()) {
    const k = Math.hypot(kx, ky, kz);
    const phase = TAU * ((i + 1) ** 2 * 0.61803398875 % 1);
    const amplitude = 0.17 * (2.5 / k) ** 0.45;
    for (let t = 0; t < SIZE; t++) {
      const angle = phase + TAU * t / SIZE;
      height[t] = Math.sin(angle) * amplitude * 2.5 / k;
      slope[t] = Math.cos(angle) * amplitude / k;
    }
    let offset = 0;
    for (let z = 0; z < SIZE; z++) {
      for (let y = 0; y < SIZE; y++) {
        const row = ky * y + kz * z;
        for (let x = 0; x < SIZE; x++) {
          const t = (row + kx * x) & (SIZE - 1);
          const s = slope[t];
          field[offset++] += kx * s;
          field[offset++] += ky * s;
          field[offset++] += kz * s;
          field[offset++] += height[t];
        }
      }
    }
  }
  return field;
}

function downsample(data: Float32Array, size: number): Float32Array {
  const half = size / 2;
  const next = new Float32Array(half ** 3 * 4);
  let src = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      const row = ((z >> 1) * half + (y >> 1)) * half;
      for (let x = 0; x < size; x++) {
        const dst = (row + (x >> 1)) * 4;
        for (let c = 0; c < 4; c++) next[dst + c] += data[src++] * 0.125;
      }
    }
  }
  return next;
}

// RGB is the signed slope on each axis (128 is flat); A is wave height in the same encoding.
export function buildWaterSpectrum(): Uint8Array<ArrayBuffer>[] {
  const mips: Uint8Array<ArrayBuffer>[] = [];
  let data = makeField();
  for (let size = SIZE; size >= 1; size /= 2) {
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = Math.min(255, Math.max(1, Math.round(128 + 127 * data[i])));
    mips.push(bytes);
    if (size > 1) data = downsample(data, size);
  }
  return mips;
}

export function createWaterSpectrum(device: GPUDevice): GPUTexture {
  const mips = buildWaterSpectrum();
  const texture = device.createTexture({
    label: "water slope spectrum",
    dimension: "3d",
    size: [SIZE, SIZE, SIZE],
    mipLevelCount: mips.length,
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  mips.forEach((data, mipLevel) => {
    const size = SIZE >> mipLevel;
    device.queue.writeTexture({ texture, mipLevel }, data, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, size]);
  });
  return texture;
}
