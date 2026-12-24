export interface CandidateJob {
  grid: number;
  dMin: number;
  keep: number;
}

// A coarser grid must still contain every cell that can pass the shader's density test.
export function candidateStride(keep: number): number {
  return keep > 1 / 4 ? 1 : keep > 1 / 16 ? 2 : 4;
}

function cost(jobs: readonly CandidateJob[], radius = Infinity): number {
  let total = 0;
  for (const job of jobs) {
    if (job.keep <= 0) continue;
    const keep = radius === Infinity ? job.keep : Math.min(job.keep, (radius / Math.max(1, job.dMin)) ** 2);
    total += Math.ceil(job.grid / candidateStride(keep)) ** 2;
  }
  return total;
}

// The cost jumps at stride boundaries. Stay on the affordable side of the last jump,
// but give the shader a continuous density cap between boundaries.
function thin(jobs: readonly CandidateJob[], max: number): void {
  let lo = 0, hi = 1;
  for (const job of jobs) hi = Math.max(hi, job.dMin);
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (cost(jobs, mid) <= max) lo = mid;
    else hi = mid;
  }
  for (const job of jobs) job.keep = Math.min(job.keep, Math.max(1 / 16, (lo / Math.max(1, job.dMin)) ** 2));
}

// Reserve the forest first. Only if even the coarsest tree grid cannot fit do we omit tree tiles.
export function fitCandidates(trees: readonly CandidateJob[], details: readonly CandidateJob[], max: number): void {
  const fullTrees = cost(trees);
  if (fullTrees + cost(details) <= max) return;
  const minDetails = cost(details, 0);
  if (fullTrees + minDetails <= max) {
    thin(details, max - fullTrees);
    return;
  }

  const minTrees = cost(trees, 0);
  const dropDetails = minTrees + minDetails > max;
  for (const job of details) job.keep = dropDetails ? 0 : Math.min(job.keep, 1 / 16);
  if (!dropDetails) max -= minDetails;
  if (fullTrees <= max) return;
  if (minTrees <= max) {
    thin(trees, max);
    return;
  }

  for (const job of [...trees].sort((a, b) => a.dMin - b.dMin)) {
    if (job.keep <= 0) continue;
    const n = Math.ceil(job.grid / 4) ** 2;
    job.keep = n <= max ? Math.min(job.keep, 1 / 16) : 0;
    if (job.keep > 0) max -= n;
  }
}
