import { L } from "../i18n";
import { BUILDINGS, MIN_DURABILITY } from "./buildings";
import { refreshServices } from "./coverage";
import { lotFront, syncPeople } from "./people";
import { fireMaterial } from "./fireSpread";
import { maintenanceCost, REPAIR_GOODS } from "./maintenanceCost";
import { Ledger } from "./storage";
import { say } from "./production";
import type { Building, SimState } from "./types";

const SALVAGED = 0.45;

// Damage is measured in percentage points, independent of its cause.
export function damageBuilding(s: SimState, id: number, amount: number): SimState {
  if (!Number.isFinite(amount) || amount <= 0 || !s.buildings[id]) return s;
  return damageStructures(s, [s.buildings[id]], () => amount, false);
}

function damageStructures(s: SimState, targets: readonly Building[], amountFor: (b: Building) => number, weather: boolean): SimState {
  let buildings = s.buildings;
  let events = s.events;
  const closed = new Set<number>();
  for (const b of targets) {
    const t = BUILDINGS[b.template];
    if (b.state !== "active" || !t || t.workSite) continue;
    const before = b.durability ?? 100;
    const durability = Math.max(0, before - amountFor(b));
    if (before === durability) continue;
    if (buildings === s.buildings) buildings = { ...buildings };
    const weathered = weather ? (b.weathered ?? 0) + before - durability : b.weathered;
    const damaged = { ...b, durability, ...(weathered ? { weathered } : {}) };
    if (durability >= MIN_DURABILITY) { buildings[b.id] = damaged; continue; }

    // Reuse construction's material payment and hand-work fallback. Only the lost share needs new materials.
    const { upgrade: _, hand: _h, haul: _haul, ...shell } = damaged;
    buildings[b.id] = { ...shell, state: "building", done: b.labor * SALVAGED, paid: false, streak: 0 };
    closed.add(b.id);
    events = say(events, s.gameMinutes, "clearing", L(
      `Здание «${t.name}» закрыто на восстановление.`,
      `The ${t.name} is closed for rebuilding.`,
    ), [b.lot.cx, b.lot.cy]);
  }
  if (buildings === s.buildings) return s;
  const next = { ...s, buildings, events };
  return closed.size ? refreshServices(syncPeople({ ...next, incoming: s.incoming.filter(f => !closed.has(f.house)) })) : next;
}

const DAILY_WEAR = 0.26;

export function weatherBuildings(s: SimState): SimState {
  const { min, max, rain, gust = 0, hazard = 0 } = s.weather.yesterday;
  const weather = s.weather.site ? (min < -1 && max > 1 ? 0.4 : 0)
    + Math.min(1.2, Math.max(0, -min - 14) * 0.07)
    + Math.min(1.6, Math.max(0, rain - 18) * 0.025)
    + Math.min(0.9, Math.max(0, max - 37) * 0.08)
    + Math.min(4, Math.max(0, gust - 15) * 0.22) + hazard : 0;
  return damageStructures(s, Object.values(s.buildings), (b) => {
    const material = fireMaterial(b);
    return DAILY_WEAR + weather * (material === "stone" ? 0.55 : material === "mixed" ? 0.78 : 1);
  }, true);
}

// Unchanged towns reuse the empty list during working hours.
const repairQueue = new WeakMap<SimState["buildings"], Building[]>();
function damagedSites(buildings: SimState["buildings"]) {
  let sites = repairQueue.get(buildings);
  if (!sites) {
    sites = Object.values(buildings).filter(b => b.state === "active" && (b.durability ?? 100) < 100);
    sites.sort((a, b) => a.durability! - b.durability! || a.id - b.id);
    repairQueue.set(buildings, sites);
  }
  return sites;
}

// Spare building labor goes to the weakest occupied structures first. The
// cost scales with damage, reaching the critical rebuild cost at total loss.
export function repairBuildings(s: SimState, hours: number, physical?:(b:Building,m:NonNullable<ReturnType<typeof maintenanceCost>>)=>number): SimState {
  if (hours <= 0 || !Number.isFinite(hours)) return s;
  const fire = s.weather.fire;
  let buildings = s.buildings;
  let ledger: Ledger | undefined;
  for (const b of damagedSites(buildings)) {
    if (fire && (fire.structureId === b.id || fire.neighbors?.some(p => p.structureId === b.id))) continue;
    const rate = 100 / ((1 - SALVAGED) * b.labor);
    const missing = 100 - b.durability!;
    const goal = Math.min(missing, hours * rate);
    const materials = maintenanceCost(b, goal);
    let scale = 1;
    if(materials&&physical){scale=physical(b,materials);}else if (materials) {
      ledger ??= new Ledger(s);
      for (const g of REPAIR_GOODS) if (materials[g] > 0) scale = Math.min(scale, ledger.stock[g] / materials[g]);
    }
    const restored = goal * scale;
    if (restored <= 1e-8) continue; // a blocked roof doesn't stop repairs elsewhere
    if (materials && ledger) for (const g of REPAIR_GOODS) ledger.take(g, materials[g] * scale, lotFront(b));
    if (buildings === s.buildings) buildings = { ...buildings };
    const left = missing - restored;
    const { durability: _, weathered: _weathered, ...rest } = b;
    buildings[b.id] = left <= 1e-8 ? rest : { ...rest, durability: 100 - left,
      ...(b.weathered ? { weathered: b.weathered * left / missing } : {}) };
    hours -= restored / rate;
    if (hours <= 1e-8) break;
  }
  return buildings === s.buildings ? s : { ...s, buildings, ...(ledger ? { stock: ledger.stock, stores: ledger.stores } : {}) };
}
