const BLENDS = [[19, 53], [102, 222]] as const;
export const PRECIP_SPANS = [38, 156, 560] as const; // metres; never resized by zoom

const smooth = (lo: number, hi: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

// The density crossfades between fixed world fields; zoom never changes a particle's position or fall speed.
export function precipBands(distance: number): readonly [number, number, number] {
  const street = smooth(...BLENDS[0], distance);
  const town = smooth(...BLENDS[1], distance);
  return [1 - street, street - town, town];
}

// f64 first, then transfer a bounded phase to the shader. Advancing by a full period changes no world position.
export const cellPhase = (metres: number, span: number): number => {
  const part = (metres % span) / span;
  return part < 0 ? part + 1 : part;
};
