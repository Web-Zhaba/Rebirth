import type { Needs, SimState } from "./types";

type Residents = SimState["residents"];

// Each run of needs-only updates for one avatar shares a token, including the initial roster.
// The token holds no previous rosters and never enters a save or a message.
const avatarNeeds = new WeakMap<Residents, { id: number }>();

export function withAvatarNeeds(sim: SimState, id: number, needs: Needs): SimState {
  const r = sim.residents[id];
  if (!r) return sim;
  const n = r.needs;
  if (n && n.food === needs.food && n.rest === needs.rest && n.social === needs.social && n.warmth === needs.warmth) return sim;
  const residents = { ...sim.residents, [id]: { ...r, needs } };
  let token = avatarNeeds.get(sim.residents);
  if (token?.id !== id) {
    token = { id };
    avatarNeeds.set(sim.residents, token);
  }
  avatarNeeds.set(residents, token);
  return { ...sim, residents };
}

// Compare with the last published roster, which may be many moves behind.
// An untracked replacement (jobs, arrivals, loading a save, etc.) always invalidates life.
export function lifeResidentsChanged(prev: Residents, next: Residents, fp: SimState["fp"]): boolean {
  if (prev === next) return false;
  if (!fp?.active) return true;
  const token = avatarNeeds.get(next);
  return token?.id !== fp.residentId || token !== avatarNeeds.get(prev);
}
