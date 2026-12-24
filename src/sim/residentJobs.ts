import { makeIdentityCache } from "./memo";
import type { Resident } from "./types";

// Keep first-worker order: food projections sum fractional production in this order.
export const residentJobCounts = makeIdentityCache((residents: Record<number, Pick<Resident, "job">>): ReadonlyMap<number, number> => {
  const counts = new Map<number, number>();
  for (const r of Object.values(residents)) if (r.job !== null) counts.set(r.job, (counts.get(r.job) ?? 0) + 1);
  return counts;
});
