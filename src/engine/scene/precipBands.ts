// Both world volumes stay around the eye at every zoom. The near field gives parallax,
// the wider one supplies finer particles behind it. Their sizes and speeds are in metres.
export const PRECIP_SPANS = [16, 38] as const;

export function precipCounts(total: number): readonly [number, number] {
  const count = Math.max(0, Math.round(total));
  const near = Math.round(count * 0.42);
  return [near, count - near];
}

// f64 first, then transfer a bounded phase to the shader. Advancing by a full period changes no world position.
export const cellPhase = (metres: number, span: number): number => {
  const part = (metres % span) / span;
  return part < 0 ? part + 1 : part;
};
