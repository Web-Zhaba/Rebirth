import { ITEM_REGISTRY } from "../sim/goods";
import { RECIPE_CATALOG } from "../sim/resourceRecipes";
import { RESOURCE_KNOWLEDGE } from "../sim/resourceProgress";
import { campaignNames, entryGate, eraNames, nextGate } from "../sim/resourceEraText";
import { roman } from "./resourceText";
import { DOMAINS, domainName, type DomainId } from "../sim/domains";
import { ERA_TWO, ERAS, INSIGHTS, MAX_QUEUE, TECH_BY_ID, TECHS, UNLOCK_NAME, type TechDef, type TechModifiers } from "../sim/tech";
import type { ProgressState, ResearchView, RoadKind } from "../sim/types";
import { decimal, L } from "../i18n";

// Pure view model of the tech panel: node states, times, what a tech opens, the era II conditions, the queue.

export type NodeState = "done" | "active" | "queued" | "available" | "locked";

export const STATE_LABEL: Record<NodeState, string> = {
  done: L("Изучено", "Researched"),
  active: L("Исследуется", "Researching"),
  queued: L("В очереди", "Queued"),
  available: L("Доступно", "Available"),
  locked: L("Закрыто", "Locked"),
};

export interface TechInput {
  progress: ProgressState;
  research: ResearchView;
  pop: number; // residents
}

export interface TechNode {
  id: string;
  name: string;
  era: number;
  domain: DomainId;
  state: NodeState;
  statusText: string; // the state as one line of text: «Исследуется, 40 %», «Закрыто: нужна технология Ремёсла»
  reason: string | null; // why a closed node is closed
  description: string;
  baseDays: number;
  days: number; // days of work still to do at the current speed (the whole tech unless it is under way)
  share: number; // 0..1, only while under way
  queuePos: number | null; // 1-based
  requires: { id: string; name: string; done: boolean }[];
  opens: string[]; // unlock names and modifier lines
  insight: { text: string; cut: number } | null; // the best insight held for it
  canStart: boolean;
  canQueue: boolean;
  canCancel: boolean;
}

export interface EraProgress {
  pop: number;
  popNeed: number;
  techs: number;
  techsNeed: number;
  met: boolean;
}

export interface TechLane {
  era: number;
  name: string;
  open: boolean; // the era is reached
  gateText?: string;
  conditions: EraProgress | null; // while a closed era has conditions
  domains: { id: DomainId; name: string; nodes: TechNode[] }[]; // only domains with a tech in this era
}

export interface TechView {
  era: number;
  eraName: string;
  speeds: { id: DomainId; name: string; speed: number }[];
  active: TechNode | null;
  queue: { node: TechNode; waits: string | null }[]; // waits: the prerequisite (or era) it is waiting for
  lanes: TechLane[];
  nodes: Map<string, TechNode>;
  idle: boolean; // nothing under way
  techsDone: number;
  techsTotal: number;
}

export const eraLabel = roman;

const SPAN_NAME: Record<RoadKind, string> = { path: L("тропа", "path"), dirt: L("грунтовая дорога", "dirt road"), footbridge: L("канатный мостик", "rope footbridge"), bridge: L("свайный мост", "pile bridge"), stone: L("каменная дорога", "stone road"), stonebridge: L("каменный мост", "stone bridge") };
const pct = (n: number): string => `${Math.round(n * 100)} %`;

// What a tech does besides the unlock keys, as player lines.
export function modifierLines(m: TechModifiers | undefined): string[] {
  const out: string[] = [];
  if (!m) return out;
  if (m.fieldYield) out.push(L(`урожай полей +${pct(m.fieldYield)}`, `field yield +${pct(m.fieldYield)}`));
  if (m.workshopOutput) out.push(L(`выработка мастерских +${pct(m.workshopOutput)}`, `workshop output +${pct(m.workshopOutput)}`));
  if (m.buildSpeed) out.push(L(`стройка быстрее на ${pct(m.buildSpeed)}`, `building ${pct(m.buildSpeed)} faster`));
  if (m.tradeOrders) out.push(L(`обменов на рынке +${m.tradeOrders}`, `market trade orders +${m.tradeOrders}`));
  if (m.tradeLimits) out.push(L("запас и предел обмена", "trade reserve and cap"));
  for (const [k, v] of Object.entries(m.bridgeSpan ?? {})) if (v) out.push(`${SPAN_NAME[k as RoadKind] ?? k}: ${L("пролёт", "span")} +${v} ${L("м", "m")}`);
  return out;
}

export const opensOf = (t: Pick<TechDef, "unlocks" | "modifiers">): string[] => [...t.unlocks.map((k) => UNLOCK_NAME[k] ?? k), ...modifierLines(t.modifiers)];

// «1 дн.», «2,5 дн.», «меньше дня».
export function formatDays(d: number): string {
  if (d < 0.1) return L("меньше дня", "under a day");
  const r = d >= 10 ? Math.round(d) : Math.round(d * 10) / 10;
  return `${decimal(String(r))} ${L("дн.", "d")}`;
}

export const eraProgress = (pop: number, p: Pick<ProgressState, "techs">): EraProgress => {
  const techs = p.techs.filter((id) => TECH_BY_ID.get(id)?.era === 1).length;
  return { pop, popNeed: ERA_TWO.pop, techs, techsNeed: ERA_TWO.techs, met: pop >= ERA_TWO.pop && techs >= ERA_TWO.techs };
};

// The badge of the «Наука» button: a tech finished since the panel was last opened, or the science stands idle.
export type TechBadge = "done" | "idle" | null;
export function techBadge(seenCount: number | null, techsCount: number, idle: boolean): TechBadge {
  if (seenCount !== null && techsCount > seenCount) return "done";
  return idle ? "idle" : null;
}
export const BADGE_TEXT: Record<Exclude<TechBadge, null>, string> = { done: L("готово", "done"), idle: L("простаивает", "idle") };

// Days of work after the best insight held for the tech (the same rule as workDays in sim/research.ts, which the UI
// does not import: it pulls in the whole sim).
const workOf = (p: Pick<ProgressState, "insights">, t: Study): number =>
  t.days * (1 - Math.max(0, ...INSIGHTS.filter((i) => i.tech === t.id && p.insights.includes(i.id)).map((i) => i.cut)));

type Study = Omit<TechDef, "era" | "requires"> & { era:number; requires:readonly string[] };
const extraDescriptions:Record<string,string> = {
  townCraft:L("Подготовка к городской экономике: в III эпохе ремесленники смогут делать кирпич, стекло и бумагу.", "Prepares the town economy: in era III craftsmen can make bricks, glass and paper."),
  engineering:L("Подготовка к промышленности: в IV эпохе открывает сталь, цемент и детали машин.", "Prepares industry: in era IV it unlocks steel, cement and machine parts."),
  electrification:L("Подготовка к электрификации: в V эпохе открывает жидкое топливо и электротовары.", "Prepares electrification: in era V it unlocks liquid fuels and electrical goods."),
};
const campaignStudies: Study[] = RESOURCE_KNOWLEDGE.map(k=>({
  ...(TECH_BY_ID.get(k.id) ?? {name:L(...campaignNames[k.id]), description:extraDescriptions[k.id], unlocks:[]}),
  id:k.id, era:k.era, domain:k.domain, requires:k.requires, days:k.hours/8,
}));
// Production unlocks come from the campaign recipes. Tag later-era goods so a
// discovery is not mistaken for immediate production without the era or site.
const recipeOpens = new Map<string, Set<string>>();
for (const recipe of RECIPE_CATALOG) {
  if (!recipe.unlock) continue;
  const lines = recipeOpens.get(recipe.unlock) ?? new Set<string>();
  const products = recipe.outputs.map(o => ITEM_REGISTRY[o.itemId].names).map(n => L(n.ru,n.en));
  if (recipe.id === "coalPower") products.push(L("угольная генерация", "coal generation"));
  if (recipe.id === "liquidPower") products.push(L("жидкотопливная генерация", "liquid-fuel generation"));
  for (const product of products) lines.add(roman(recipe.era) + ": " + product);
  recipeOpens.set(recipe.unlock,lines);
}
const campaignById = new Map(campaignStudies.map(t=>[t.id,t]));
const campaignEras = eraNames.map((name,i)=>({id:i+1,name:L(...name)}));

export function buildTechView(inp: TechInput): TechView {
  const { progress: p, research: r } = inp;
  const activeId = r.active?.techId ?? null;

  const campaign = r.campaign;
  const catalog = campaign ? campaignStudies : TECHS;
  const byId: ReadonlyMap<string, Study> = campaign ? campaignById : TECH_BY_ID;
  const eras = campaign ? campaignEras : ERAS;
  const make = (t: Study): TechNode => {
    const done = p.techs.includes(t.id);
    const isActive = activeId === t.id;
    const qi = p.research.queue.indexOf(t.id);
    const eraBlocked = t.era > p.era;
    const missing = t.requires.map((id) => byId.get(id)).filter((x): x is Study => !!x && !p.techs.includes(x.id));
    const blocker = done ? null : eraBlocked ? "era" : missing.length ? "tech" : null;
    const state: NodeState = done ? "done" : isActive ? "active" : qi >= 0 ? "queued" : blocker ? "locked" : "available";
    const speed = r.speeds[t.domain] ?? 1;
    const need = campaign ? t.days : workOf(p, t);
    const share = isActive && r.active ? r.active.share : 0;
    const days = isActive && r.active ? r.active.etaMinutes / 1440 : need / speed;
    const reason = state === "locked" ? (eraBlocked ? `${L("нужна эпоха", "requires era")} ${eraLabel(t.era)}` : missing.length ? `${L("нужна технология", "requires")} ${missing.map((x) => x.name).join(", ")}` : null) : null;
    const insight = !campaign && INSIGHTS.filter((i) => i.tech === t.id && p.insights.includes(i.id)).sort((a, b) => b.cut - a.cut)[0];
    const statusText =
      state === "done" ? L("Изучено", "Researched")
      : state === "active" ? L(`Исследуется, ${Math.floor(share * 100)} %`, `Researching, ${Math.floor(share * 100)}%`)
      : state === "queued" ? L(`В очереди, №${qi + 1}`, `Queued, #${qi + 1}`)
      : state === "locked" ? `${L("Закрыто", "Locked")}${reason ? `: ${reason}` : ""}`
      : campaign && p.research.queue.length >= MAX_QUEUE ? L("Очередь заполнена", "The queue is full")
      : `${L("Доступно", "Available")}, ${formatDays(days)}`;
    const startable = !r.active && blocker === null && (!campaign || (state === "available" && p.research.queue.length < MAX_QUEUE));
    return {
      id: t.id,
      name: t.name,
      era: t.era,
      domain: t.domain,
      state,
      statusText,
      reason,
      description: t.description,
      baseDays: t.days,
      days,
      share,
      queuePos: qi >= 0 ? qi + 1 : null,
      requires: t.requires.map((id) => ({ id, name: byId.get(id)?.name ?? id, done: p.techs.includes(id) })),
      opens: campaign ? [...opensOf(t), ...(recipeOpens.get(t.id) ?? [])] : opensOf(t),
      insight: insight ? { text: insight.text, cut: insight.cut } : null,
      canStart: startable,
      canQueue: !done && !isActive && qi < 0 && !eraBlocked && (!campaign || blocker === null) && !startable && p.research.queue.length < MAX_QUEUE,
      canCancel: isActive || qi >= 0,
    };
  };

  const nodes = new Map<string, TechNode>(catalog.map((t) => [t.id, make(t)]));
  const lanes: TechLane[] = eras.map((e) => ({
    era: e.id,
    name: e.name,
    open: e.id <= p.era,
    ...(campaign && e.id===p.era && e.id<eras.length ? {gateText:L("Переход к следующей эпохе: ","Next era requirements: ")+L(...nextGate(e.id,campaign.streakDays))} : campaign && e.id>p.era ? {gateText:L("Условия перехода: ","Entry requirements: ")+L(...entryGate(e.id))} : {}),
    conditions: !campaign && e.id === 2 && p.era < 2 ? eraProgress(inp.pop, p) : null,
    domains: DOMAINS.map((d) => ({ id: d.id, name: domainName(d.id), nodes: catalog.filter((t) => t.era === e.id && t.domain === d.id).map((t) => nodes.get(t.id)!) })).filter((d) => d.nodes.length > 0),
  }));
  return {
    era: p.era,
    eraName: eras.find(e=>e.id===p.era)?.name ?? "",
    speeds: DOMAINS.map((d) => ({ id: d.id, name: d.name, speed: r.speeds[d.id] ?? 1 })),
    active: activeId ? (nodes.get(activeId) ?? null) : null,
    queue: p.research.queue
      .map((id) => nodes.get(id))
      .filter((n): n is TechNode => !!n)
      .map((node) => ({ node, waits: node.era > p.era ? `${L("эпоха", "era")} ${eraLabel(node.era)}` : (node.requires.find((q) => !q.done)?.name ?? null) })),
    lanes,
    nodes,
    idle: r.active === null,
    techsDone: p.techs.length,
    techsTotal: catalog.length,
  };
}
