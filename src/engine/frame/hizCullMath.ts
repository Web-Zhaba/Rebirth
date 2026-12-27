// Pure TypeScript reference helpers matching `frame/hizCull.wgsl` and `frame/hiz.wgsl`.
// Used by unit tests to verify conservative Hi-Z downsampling and sphere projection bounds.

export function hizSphereSpan(a: number, w: number, r: number, t: number): [number, number] {
  const s = r * Math.sqrt(Math.max(a * a + w * w - r * r, 0));
  const d = (w * w - r * r) * t;
  return [(a * w - s) / d, (a * w + s) / d];
}

export function hizMipLevel(span: number, levels: number): number {
  if (levels <= 1) return 0;
  const lvl = span <= 1 ? 0 : 32 - Math.clz32(span - 1);
  return Math.min(lvl, levels - 1);
}

// Conservative 2-mip downsample step plan matching `HiZ.build()` in `hiz.ts`.
// Uses `down2` for pairs `(k, k+1)` whenever mip `k` has even dimensions and
// `k + 1` exists; falls back to `down` otherwise so odd-dimension edges remain exact.
export function planHizPasses(width: number, height: number, mips: number): { mip: number; dual: boolean }[] {
  const plan: { mip: number; dual: boolean }[] = [];
  let k = 1;
  while (k < mips) {
    const wk = Math.max(1, width >> k);
    const hk = Math.max(1, height >> k);
    if (k + 1 < mips && (wk & 1) === 0 && (hk & 1) === 0) {
      plan.push({ mip: k, dual: true });
      k += 2;
    } else {
      plan.push({ mip: k, dual: false });
      k += 1;
    }
  }
  return plan;
}

// CPU reference for `hizOccluded` against a flat mip-0 buffer of reversed-Z depths.
export function hizTestMinDepth(
  pyramid: readonly Float32Array[],
  dims: readonly [number, number][],
  loU: number,
  loV: number,
  hiU: number,
  hiV: number,
): { level: number; far: number } {
  const [w0, h0] = dims[0];
  const p0x = Math.min(w0 - 1, Math.max(0, Math.floor(loU * w0)));
  const p0y = Math.min(h0 - 1, Math.max(0, Math.floor(loV * h0)));
  const p1x = Math.min(w0 - 1, Math.max(0, Math.floor(hiU * w0)));
  const p1y = Math.min(h0 - 1, Math.max(0, Math.floor(hiV * h0)));
  const span = Math.max(p1x - p0x, p1y - p0y);
  const level = hizMipLevel(span, pyramid.length);
  const [lw, lh] = dims[level];
  const ax = Math.min(p0x >> level, lw - 1);
  const ay = Math.min(p0y >> level, lh - 1);
  const bx = Math.min(p1x >> level, lw - 1);
  const by = Math.min(p1y >> level, lh - 1);
  const mip = pyramid[level];
  const far = Math.min(mip[ay * lw + ax], mip[ay * lw + bx], mip[by * lw + ax], mip[by * lw + bx]);
  return { level, far };
}
