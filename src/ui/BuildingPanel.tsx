import { GOOD_NAMES, GOODS_UPGRADE, needsAt, zeroStock } from "../sim/goods";
import { useEffect, useState } from "preact/hooks";
import { BUCKETS } from "../sim/bucketCrew";
import { FireDepotControl } from "./FireDepotControl";
import { fireMaterial } from "../sim/fireSpread";
import { maintenanceCost, siteMaterials } from "../sim/maintenanceCost";
import { BUILDINGS, MIN_DURABILITY, floorArea, isFarm, homesOf, houseCapacity, JOB_NAMES, materialsOf, maxLevel, STORE_GROUPS, type JobGroup, type Materials, type StoreGroup, upgradable } from "../sim/buildings";
import { storeAmount, storeGroupName } from "./buildMenu";
import { domainName } from "../sim/domains";
import { kindName, siteDomain, siteTitle } from "../sim/heritage";
import { SPEED } from "../sim/research";
import { upgradeBlockers } from "../sim/coverage";
import { foundationKindText } from "../sim/foundationLots";
import { realName } from "../sim/items";
import { MUSEUM } from "../sim/museum";
import { museumView, pullPct, researchPct } from "./museumModel";
import { openMuseum } from "./MuseumPanel";
import { queuedLabel } from "../sim/clock";
import { handHours } from "../sim/production";
import { DIG, revealedArea } from "../sim/excavation";
import { SERVICE, SERVICES } from "../sim/services";
import { massText } from "../sim/units";
import { familyGenitive } from "../sim/people";
import type { ComponentChildren } from "preact";
import type { Building, BuildingQuery, FoundFoundation, Needs, ProductionInfo, Stock } from "../sim/types";
import { selectedBuilding } from "../view/selection";
import { tool } from "../map/tools";
import { buildings, digs, gameClock, queryBuilding, state, stock } from "../simClient";
import { act, InspectorHead, Line, num, plural, Section, siteEta, SiteLevers } from "./InspectorParts";
import { buildingCondition, buildingRemaining, buildingStatus, OUTPUT, templateIcon } from "./inspectorModel";
import { JOB_ICON, PRIORITY_LONG, staffLimit } from "./jobsModel";
import { Button, Confirm, IconButton, ProgressBar } from "./kit";
import { nameOfStall, openMarket, TRADE_LABEL } from "./MarketPanel";
import { openTownhall } from "./TownhallPanel";
import { marketView } from "./marketModel";
import { closePanel, rightPanel } from "./panels";
import { buildFactorText, workFactorText } from "./weatherModel";
import { duplicateTool } from "./actionModel";
import { lockOf, pickTool } from "../map/toolPick";
import { followResident } from "./follow";
import { enterFirstPersonMode, fpEnabled } from "./firstPersonStore";
import type { View } from "../view/view";
import { NeedsBars } from "./NeedsBars";
import { Icon } from "./Icon";
import { SEMANTIC_IDS } from "./semanticIds";
import { decimal, L } from "../i18n";

const REFRESH_MS = 4000;

const pct = (v: number) => `${Math.round(v * 100)} %`;

const MATERIAL_NAMES = {
  wood: L("Дерево", "Wood"),
  mixed: L("Дерево и камень", "Wood and stone"),
  stone: L("Камень", "Stone"),
};

const MISSING: Record<string, string> = { [L("брёвна", "logs")]: L("Нет брёвен", "No logs"), [L("брёвна (на уголь)", "logs (for charcoal)")]: L("Нет брёвен (на уголь)", "No logs (for charcoal)"), [L("доски", "planks")]: L("Нет досок", "No planks") };

const MATERIALS: [keyof Materials, string, string][] = [
  ["logs", L("брёвна", "logs"), L("м³", "m³")],
  ["planks", L("доски", "planks"), L("м³", "m³")],
  ["stone", L("камень", "stone"), L("т", "t")],
];

// What a site under construction takes from the stock, and the hand-made hours its shortfall adds.
function SiteMaterials({ m, paid, hand, haul, st }: { m: Materials | undefined; paid: boolean; hand?: number; haul?: number; st: Stock | null }) {
  if (!m) return null;
  const need = MATERIALS.filter(([g]) => m[g] > 0)
    .map(([g, name, unit]) => `${name} ${num(m[g])} ${unit}`)
    .join(" · ");
  const extra = paid ? (hand ?? 0) : st ? handHours(m, st) : 0;
  return (
    <div class="prod">
      <div>
        {paid ? L("Взято", "Taken") : L("Потребуется", "Needed")}: {need}
      </div>
      {extra > 0 ? (
        <div class="prod-warn">
          {paid ? L("Не хватило на складе", "The store fell short") : L("Не хватает на складе", "The store is short")}: {L(`ещё ${num(extra)} ч ручной работы`, `${num(extra)} more h of hand work`)}
        </div>
      ) : (
        <div class="people-note">{paid ? L("Хватило запасов склада", "The store had enough") : L("Запасов склада хватает", "The store has enough")}</div>
      )}
      {paid && (haul ?? 0) >= 0.05 && <div class="people-note">{L(`Подвоз со складов: ${num(haul!)} ч работы`, `Carting from the stores: ${num(haul!)} h of work`)}</div>}
    </div>
  );
}

// A building "as it was" on the foundation of a known old kind: its real name and what it adds to the research.
function Restored({ b, site }: { b: Building; site: FoundFoundation | undefined }) {
  const domain = siteDomain(site?.cls);
  const w = b.restoreWeight ?? 0;
  return (
    <div class="prod">
      <div>
        {L("Восстановлено как было", "Restored as it was")}{site?.cls ? ` · ${kindName(site.cls)}` : ""}
      </div>
      {domain && (
        <div class="people-note">
          {w > 0 ? L(`Вклад в науку: +${num(w * SPEED.restored * 100)} % к скорости: ${domainName(domain)}`, `Research contribution: +${num(w * SPEED.restored * 100)}% speed: ${domainName(domain)}`) : L(`Область: ${domainName(domain)}; вклад появится, когда постройка будет готова`, `Field: ${domainName(domain)}; the contribution starts once the building is finished`)}
        </div>
      )}
      {BUILDINGS[b.template]?.monument && b.state === "active" && <div class="people-note">{L("Дома в 200 м довольнее, земля там дороже.", "Houses within 200 m are happier and land there is worth more.")}</div>}
    </div>
  );
}

// A finished museum at a glance: each hall with its theme and how full it is, what the halls give, and the way into the
// museum window, where themes are chosen (MuseumPanel.tsx).
function MuseumSummary({ b }: { b: Building }) {
  const st = state.value!;
  const v = museumView({ finds: st.finds, buildings: st.buildings, articles: st.articles, museumStaff: st.museumStaff ?? {} });
  const m = v.museums.find((x) => x.id === b.id);
  if (!m) return null;
  const value = m.halls.reduce((n, h) => n + h.value, 0);
  const empty = m.halls.find((h) => !h.theme)?.index ?? null;
  return (
    <Section title={L("Экспозиция", "Exhibitions")}>
      <div class="insp-line">
        <span class="insp-label">{L("Залов занято", "Halls in use")}</span>
        <span class="insp-value">
          {m.halls.filter((h) => h.theme).length} {L("из", "of")} {m.halls.length}
        </span>
      </div>
      <ul class="mu-sum">
        {m.halls.map((h) => (
          <li key={h.index} class={h.theme ? `dom-${h.domain}` : "is-empty"}>
            <span class="mu-sum-n">{h.index + 1}</span>
            <span class="mu-sum-t">{h.themeName ?? L("пусто", "empty")}</span>
            {h.theme && <span class="mu-sum-v">{h.shown === h.showable && h.shown >= MUSEUM.min ? L("полная", "complete") : `${h.shown}/${h.showable}`}</span>}
          </li>
        ))}
      </ul>
      <div class="people-note">
        {value > 0
          ? L(`Наука +${num(researchPct(value))} %, город +${num(pullPct(value))} %`, `Research +${num(researchPct(value))}%, town +${num(pullPct(value))}%`)
          : v.themes.length === 0
            ? L("Находок для выставок пока нет: раскапывайте фундаменты.", "No finds to exhibit yet: dig foundations.")
            : L("Залы пока ничего не дают.", "The halls give nothing yet.")}
        {m.staff < 1 && L(` Работников ${Math.round(m.staff * 100)} %: залы работают в той же доле.`, ` Staff at ${Math.round(m.staff * 100)}%: the halls work at that share.`)}
      </div>
      {v.idleReady > 0 && <div class="prod-warn">{L(`Полных тем без зала: ${v.idleReady}`, `Complete themes without a hall: ${v.idleReady}`)}</div>}
      <Button variant="primary" onClick={() => openMuseum(b.id, empty)}>
        {L("Открыть экспозицию", "Open the exhibitions")}
      </Button>
    </Section>
  );
}

const moodWord = (m: number) => (m >= 75 ? L("отличное", "excellent") : m >= 55 ? L("хорошее", "good") : m >= 35 ? L("неважное", "so-so") : L("плохое", "poor"));

// Residents or workers of the selected building, fetched from the worker while the panel is open.
// `bump` changes when something that moves the workers does (staff limit, priority), so the list is fetched again at once.
function useResidents(id: number | null, active: boolean, bump: string): BuildingQuery | null {
  const [data, setData] = useState<{ id: number; q: BuildingQuery | null } | null>(null);
  useEffect(() => {
    if (id === null || !active) return;
    let alive = true;
    const load = () =>
      void queryBuilding(id).then((q) => {
        if (alive) setData({ id, q });
      });
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id, active, bump]);
  return data && data.id === id ? data.q : null;
}

// Whether Production below has anything to show for this workplace (the share of forest or water around a site is
// shown where the building needs one).
const hasProduction = (template: string, p: ProductionInfo): boolean => (!!p.site && !!BUILDINGS[template]?.needs) || !!p.orchard || !!p.fieldWork || !!p.store || !!p.haul || !!p.full || !!p.fields || !!p.missing || !!p.hunting;

function Production({ template, p }: { template: string; p: ProductionInfo }) {
  const site = p.site;
  return (
    <div class="prod">
      {site && BUILDINGS[template]?.needs?.forest !== undefined && <div>{L("Лес вокруг:", "Forest around:")} {pct(site.forest)}</div>}
      {site && BUILDINGS[template]?.needs?.water !== undefined && <div>{L("Вода рядом:", "Water nearby:")} {pct(site.water)}</div>}
      {p.orchard && <div>{p.orchard.ripeDays > 0 ? L(`Деревья растут: ещё ${p.orchard.ripeDays} дн.`, `Trees are growing: ${p.orchard.ripeDays} more d`) : L(`Урожай этого года: ${pct(p.orchard.quality)}`, `This year’s crop: ${pct(p.orchard.quality)}`)}</div>}
      {p.fieldWork && (
        <div>
          {p.fieldWork.kind === "forestry"
            ? L(
                `Делянки: вырублено ${p.fieldWork.depleted} · саженцы ${p.fieldWork.recovering} · зрелый лес ${pct(p.fieldWork.healthShare)}`,
                `Coupes: ${p.fieldWork.depleted} felled · ${p.fieldWork.recovering} saplings · ${pct(p.fieldWork.healthShare)} mature`,
              )
            : L(
                `Рыбные места: выловлено ${p.fieldWork.depleted} · сети и прикорм ${p.fieldWork.recovering} · запас рыбы ${pct(p.fieldWork.healthShare)}`,
                `Fishing spots: ${p.fieldWork.depleted} fished · ${p.fieldWork.recovering} baited · ${pct(p.fieldWork.healthShare)} stock`,
              )}
        </div>
      )}
      {p.store &&
        (Object.keys(p.store.room) as StoreGroup[]).map((g) => {
          const held = STORE_GROUPS[g].reduce((n, k) => n + (p.store!.held[k] ?? 0), 0);
          return (
            <div key={g}>
              {storeGroupName(g).replace(/^./, (c) => c.toUpperCase())}: {storeAmount(g, held)} {L("из", "of")} {storeAmount(g, p.store!.room[g]!)}
            </div>
          );
        })}
      {p.haul && p.haul.share >= 0.005 && <div>{L(`До склада ${Math.round(p.haul.metres)} м: подвоз берёт ${pct(p.haul.share)} времени`, `${Math.round(p.haul.metres)} m to the store: carting takes ${pct(p.haul.share)} of the time`)}</div>}
      {p.full && <div class="prod-warn">{L("Склады полны: работа стоит", "The stores are full: work has stopped")}</div>}
      {p.fields && (
        <div>
          {p.fields.count > 0 ? (
            <>
              <div>
                {L("Полей:", "Fields:")} {p.fields.count}, {num(p.fields.ha)} {L("га", "ha")}
              </div>
              <div>{L("Засеяно:", "Sown:")} {pct(p.fields.sown)}</div>
              <div>
                {L("Сжато:", "Reaped:")} {massText(p.fields.reaped)} {L("из", "of")} {massText(p.fields.expected)}
              </div>
            </>
          ) : (
            <div class="people-note">{L("Нет полей в радиусе 400 м", "No fields within 400 m")}</div>
          )}
        </div>
      )}
      {p.hunting && <div>{p.hunting.text}{p.hunting.cargo ? ` · ${massText(p.hunting.cargo)}` : ""}</div>}
      {p.missing && <div class="prod-warn">{MISSING[p.missing] ?? `${L("Нет", "Missing")}: ${p.missing}`}</div>}
    </div>
  );
}

// Group and priority of a workplace, and its staff limit with − / + (0 closes hiring).
function StaffControl({ id, group, jobs, workers, staff }: { id: number; group: JobGroup; jobs: number; workers: number; staff: number | undefined }) {
  const priority = state.value?.levers.jobs?.[group] ?? 2;
  const limit = staffLimit(staff, jobs);
  const set = (next: number) => act({ type: "setStaff", id, staff: next });
  return (
    <div class="staff">
      <div class="insp-line staff-line">
        <span class="insp-label">{L("Работают", "Working")}</span>
        <span class="staff-ctl" role="group" aria-label={L("Лимит найма", "Hiring limit")}>
          <IconButton icon="minus" size={14} label={L("Меньше работников", "Fewer workers")} disabled={limit <= 0} onClick={() => set(limit - 1)} />
          <b aria-live="polite">
            {workers} {L("из", "of")} {limit}
          </b>
          <IconButton icon="plus" size={14} label={L("Больше работников", "More workers")} disabled={limit >= jobs} onClick={() => set(limit + 1)} />
        </span>
      </div>
      <Line icon={JOB_ICON[group]} label={`${L("Группа", "Group")}: ${JOB_NAMES[group]}`}>
        {L("приоритет", "priority")} {PRIORITY_LONG[priority].toLowerCase()}
      </Line>
      {limit < jobs && (
        <div class="people-note">
          {L(`Мест ${jobs}, найм ограничен до ${limit}`, `${jobs} jobs, hiring limited to ${limit}`)}
        </div>
      )}
      {priority === 0 && <div class="prod-warn">{L("Найм закрыт: приоритет группы «Нет»", "Hiring closed: group priority is “None”")}</div>}
    </div>
  );
}

const EMPTY_STOCK: Stock = zeroStock();

// A market at a glance: each stall with what it trades, and the way into the market window (MarketPanel.tsx).
function MarketSummary() {
  if(resourcePort.value)return <Section title={L("Рынок физических партий","Physical batch market")}><div class="people-note">{L("Грузы, цена и резерв проверяются по реальным складам и дорогам.","Cargo, price and escrow are checked against actual stores and roads.")}</div><Button variant="primary" onClick={openMarket}>{L("Открыть рынок","Open the market")}</Button></Section>;
  const st = state.value!;
  const v = marketView(st.progress, st.levers.trade, st.economy.trade, st.economy.traders);
  return (
    <Section title={L("Торговый ряд", "The market row")}>
      <ul class="mk-sum">
        {v.stalls.map((s) => (
          <li key={s.index} class={`is-${s.state}`}>
            <span class="mk-sum-n">{s.index + 1}</span>
            <span class="mk-sum-name">{nameOfStall(s.index)}</span>
            <span class="mk-sum-t">
              {s.order ? (
                <>
                  <Icon name={OUTPUT[s.order.give].icon} size={14} />
                  {TRADE_LABEL[s.order.give]}
                  <Icon name="arrowRight" size={12} />
                  <Icon name={OUTPUT[s.order.get].icon} size={14} />
                  {TRADE_LABEL[s.order.get]}
                </>
              ) : s.state === "free" ? (
                L("свободен", "free")
              ) : (
                L(`закрыт: ${s.tech?.name ?? ""}`, `shut: ${s.tech?.name ?? ""}`)
              )}
            </span>
          </li>
        ))}
      </ul>
      <div class="people-note">{L("Обмен общий для всех рынков города", "The trade is shared by all the town's markets")}</div>
      <Button variant="primary" onClick={openMarket}>
        {L("Открыть рынок", "Open the market")}
      </Button>
    </Section>
  );
}

// The town hall at a glance: the form of rule and the head, and the way into its window (TownhallPanel.tsx).
function HallSummary() {
  const v = state.value?.govView;
  return (
    <Section title={L("Правление", "Rule")}>
      {v && (
        <Line label={v.form === "monarchy" ? L("Монархия", "Monarchy") : L("Республика", "Republic")} tone={v.head ? undefined : "warn"}>
          {v.head ? `${v.head.name}, ${v.head.age} ${plural(v.head.age, "год", "года", "лет", "year")}` : L("главы нет", "no head")}
        </Line>
      )}
      <Button variant="primary" onClick={() => openTownhall("rule")}>
        {L("Открыть ратушу", "Open the town hall")}
      </Button>
    </Section>
  );
}

// One resident: name and age, follow, what they do, their needs and what is hard for them.
function PersonRow({ view, id, name, age, needs, problems, children }: { view?: View; id: number; name: string; age: number; needs?: Needs; problems?: string[]; children: ComponentChildren }) {
  return (
    <div class="person">
      <div class="person-line">
        <span class="person-name">{name}</span>
        <span class="person-age">
          {age} {plural(age, "год", "года", "лет", "year")}
        </span>
        <IconButton icon="locate" size={14} class="person-follow" label={`${L("Следить за", "Follow")} ${name}`} onClick={() => followResident(id, name)} />
        {import.meta.env.DEV && fpEnabled.value && <IconButton icon="traffic" size={14} class="person-follow" label={`${L("От 1-го лица за", "First person as")} ${name}`} onClick={() => void enterFirstPersonMode(id, view)} />}
      </div>
      <div class="person-role">{children}</div>
      {needs && <NeedsBars needs={needs} compact />}
      {problems && problems.length > 0 && (
        <div class="prod-warn">
          {L("Тяжело:", "Struggling:")} {problems.join(", ")}
        </div>
      )}
    </div>
  );
}

// Inspector of the selected building (right slot).
import { Workshop } from "./Workshop";
import {resourcePort} from "./resourcePort";
import {culturalBuilding} from "./culturalBuilding";
export function BuildingPanel({ view }: { view?: View }) {
  const [confirming, setConfirming] = useState(false);
  const id = selectedBuilding.value;
  const b = id === null ? undefined : buildings.value?.[id];
  const t = b ? BUILDINGS[b.template] : undefined;
  const site = b?.foundationId ? state.value?.finds.foundations.find((f) => f.id === b.foundationId) : undefined;
  const shown = !!b && !!t && !tool.value && rightPanel.value === "inspector";
  const dig = b && b.template === DIG.template && b.state === "active" ? digs.value.find((d) => d.id === b.id) : undefined;
  const snap = state.value;
  const upgradeNote = b && snap && upgradable(b) ? upgradeBlockers(snap, b, snap.houseMood[b.id], snap.houseGoods?.[b.id]) : null;
  const group = t?.group ?? null;
  const info = useResidents(id, shown && b?.state === "active", `${b?.staff ?? "-"}|${group ? (state.value?.levers.jobs?.[group] ?? 2) : "-"}`);
  const ws = snap?.weather;
  const weatherWork = b && b.state === "active" && info?.kind === "workplace" ? workFactorText(b.template, ws) : null;
  const weatherBuild = b && b.state !== "active" ? buildFactorText(ws) : null;
  useEffect(() => setConfirming(false), [id]);
  if (!b || !t || !shown) return null;
  const upgrading = b.state === "active" && !!b.upgrade;
  const queued = b.state === "active" && !upgrading ? null : queuedLabel(gameClock.value, state.value?.levers); // «начнут в 07:00» outside work hours
  const shortfall = b.state === "planned" && !b.paid && handHours(materialsOf(b) ?? t.materials, stock.value ?? EMPTY_STOCK) > 0;
  const { durability, repairing, burning, carriers, drawing, mood } = buildingCondition(b, ws);
  const escaping = burning ? ws?.fire?.evacuees?.filter(e => e.structureId === b.id).length ?? 0 : 0;
  const fireFirst = ws?.fire?.priority === b.id;
  const chip = burning ? { label: L("горит", "on fire"), tone: "bad" as const } : buildingStatus(b, info, shortfall);
  const repairMaterials = maintenanceCost(b);
  const culture = resourcePort.value ? culturalBuilding(b) : null;
  const workTitle = repairing ? L("Восстановление", "Repair") : upgrading ? L("Перестройка", "Rebuild") : L("Стройка", "Construction");
  const jobs = info?.kind === "workplace" ? info.capacity : t.jobs;
  const capacity =
    t.residents > 0
      ? L(`Вмещает ${houseCapacity(b)} чел.`, `Houses ${houseCapacity(b)} people`)
      : isFarm(b.template) && info?.kind !== "workplace"
        ? L("Места зависят от полей", "Jobs depend on the fields")
        : jobs > 0
          ? `${jobs} ${plural(jobs, "рабочее место", "рабочих места", "рабочих мест", "job")}`
          : null;
  const occupied = info?.kind === "house" ? info.households.some((h) => h.people.length > 0) : info?.kind === "workplace" && info.workers.length > 0;
  const duplicate = duplicateTool(b.template, b.asItWas ? b.foundationId : undefined);
  const onDuplicate = () => {
    if (!duplicate || lockOf(duplicate.tool, duplicate.variant)) return void (duplicate && pickTool(duplicate.tool, duplicate.variant)); // a closed one says why
    closePanel(); // before the pick: closing the panel drops the tool in hand
    pickTool(duplicate.tool, duplicate.variant);
  };
  const onDemolish = () => {
    act({ type: "demolish", id: b.id });
    selectedBuilding.value = null;
  };
  // Work left on the site: construction, or the rebuild of a finished house.
  const left = buildingRemaining(b);
  const labor = upgrading ? b.upgrade!.labor : b.labor;
  const share = labor > 0 ? (labor - left) / labor : 1;
  const output = info?.kind === "workplace" && info.production?.good ? { ...OUTPUT[info.production.good], made: info.production.yesterday } : null;
  const residents = info?.kind === "house" ? info.households.reduce((a, h) => a + h.people.length, 0) : 0;
  const height = Math.round(b.height * 10) / 10;
  const size = b.foundationId ? L(`${Math.round(floorArea(b))} м² этажей, высота ${decimal(String(height))} м`, `${Math.round(floorArea(b))} m² of floors, height ${height} m`) : L(`${t.along} × ${t.deep} м, высота ${decimal(String(height))} м`, `${t.along} × ${t.deep} m, height ${height} m`);
  const level = b.foundationId ? ` · ${L("этажей", "floors")} ${b.level}${b.level < maxLevel(b) ? ` ${L("из", "of")} ${maxLevel(b)}` : ""}` : b.zone === "res" && b.state === "active" ? ` · ${L("уровень", "level")} ${b.level} ${L("из", "of")} ${maxLevel(b)}` : "";
  return (
    <aside class="rs-panel inspector panel" aria-labelledby={SEMANTIC_IDS.buildingInspectorTitle}>
      <InspectorHead icon={templateIcon(b.template)} title={(snap && realName(snap, b)) ?? (b.asItWas && site ? siteTitle(site) : t.name)} chip={chip} sub={`${size}${level}`} onClose={closePanel} headingId={SEMANTIC_IDS.buildingInspectorTitle} />
      {culture&&<Section><Line label={L("Стиль","Style")}>{L(...culture.form)}</Line><Line label={L("Климат","Climate")}>{L(...culture.climate)}</Line><Line label={L("Материал","Material")}>{L(...culture.material)}</Line></Section>}
      {resourcePort.value&&<Workshop key={b.id} port={resourcePort.value} id={b.id}/>}
      {!t.workSite && (b.state === "active" || repairing) && (
        <Section>
          {!culture&&<Line label={resourcePort.value?L("Материал по модели пожара","Fire material model"):L("Материал", "Material")}>{MATERIAL_NAMES[fireMaterial(b)]}</Line>}
          <Line label={L("Прочность", "Durability")} tone={repairing || burning ? "bad" : durability < 100 ? "warn" : undefined}>
            {durability}{L(" %", "%")}
          </Line>
          <ProgressBar value={durability / 100} label={L("Прочность", "Durability")} tone={repairing || burning ? "bad" : durability === 100 ? "ok" : undefined} />
          {burning && (
            <Line icon="well" label={L("Носят воду к зданию", "Carrying water here")} tone={carriers ? "ok" : "bad"}>
              {ws?.fireResponse === false ? L("Тушение выкл.", "Response off") : `${carriers} ${plural(carriers, "чел.", "чел.", "чел.", "person", "people")}`}
            </Line>
          )}
          {escaping > 0 && (
            <Line label={L("Эвакуация", "Evacuating")} tone="warn">
              {escaping} {plural(escaping, "чел.", "чел.", "чел.", "person", "people")}
            </Line>
          )}
          {burning && ws?.fireResponse !== false && (
            <Button icon="well" variant="primary" aria-pressed={fireFirst}
              onClick={() => act({ type: "setFirePriority", id: fireFirst ? null : b.id })}>
              {fireFirst ? L("Снять приоритет тушения", "Clear firefighting priority") : L("Тушить первым", "Fight this fire first")}
            </Button>
          )}
          {mood < -0.05 && (
            <Line label={L("К настроению жильцов", "Residents’ mood target")} tone="warn">
              −{decimal(String(Math.round(-mood * 10) / 10))}
            </Line>
          )}
          {(b.weathered ?? 0) >= 0.1 && <Line label={L("Износ от времени и погоды", "Wear from age and weather")}>{decimal(String(Math.round(b.weathered! * 10) / 10))}{L(" п.п.", " pp")}</Line>}
          {repairing ? (
            <div class="people-note">{L("Здание закрыто до конца восстановления.", "Closed until rebuilding is complete.")}</div>
          ) : durability < 100 && (
            <>
              {repairMaterials && MATERIALS.some(([g]) => repairMaterials[g] > 0) && (
                <Line label={L("На полный ремонт", "Full repair cost")}>
                  {MATERIALS.filter(([g]) => repairMaterials[g] > 0).map(([g, name, unit]) =>
                    `${name} ${decimal(String(Math.ceil(repairMaterials[g] * 100) / 100))} ${unit}`).join(" · ")}
                </Line>
              )}
              <div class="people-note">{L(
                `При прочности ниже ${MIN_DURABILITY} % здание закроется. Свободные строители чинят здания, если есть материалы и нет огня.`,
                `The building closes below ${MIN_DURABILITY}% durability. Spare builders make repairs when materials are available and no fire is active.`,
              )}</div>
            </>
          )}
          {t.water && t.service && b.state === "active" && (
            <>
              <Line icon="well" label={L("Набирают воду", "Drawing water")}>
                {burning ? L("Колодец горит", "Well on fire") : `${drawing} ${L("из", "of")} ${BUCKETS.perWell}`}
              </Line>
              <div class="people-note">{L(
                `При пожаре взрослые в пределах ${BUCKETS.muster} м от колодца носят воду к зданиям в пределах ${t.service.reach} м от него. Нужны готовые дороги.`,
                `In a fire, adults living within ${BUCKETS.muster} m of the well carry water to buildings within ${t.service.reach} m of it. Routes require completed roads.`,
              )}</div>
            </>
          )}
        </Section>
      )}
      {t.fireDepot && <FireDepotControl b={b} />}
      {b.foundationId && (
        <Section>
          {b.asItWas && <Restored b={b} site={site} />}
          {!b.asItWas && <div class="people-note">{b.state === "active" ? L("Стоит на старом фундаменте", "Stands on an old foundation") : L("Строится на старом фундаменте", "Being built on an old foundation")}</div>}
          {!b.asItWas && site?.cls && <div class="people-note">{foundationKindText(site, t)}</div>}
        </Section>
      )}
      {b.template === MUSEUM.template && b.state === "active" && snap && <MuseumSummary b={b} />}
      {(left > 0 || b.state !== "active") && (
        <Section title={workTitle}>
          {left > 0 && (
            <>
              <div class="insp-progress">
                <b>
                  {Math.floor(share * 100)}
                  {L(" %", "%")}
                </b>
                <ProgressBar big value={share} label={workTitle} />
              </div>
              <Line icon="hourglass" label={L("Осталось", "Left")}>
                {num(left)} {L("чел.-ч", "person-h")}
              </Line>
              <Line label={L("Ждать", "Wait")}>{b.awaitsRoad ? L("пока не достроят дорогу", "until the road is built") : siteEta(left, b.id) || "—"}</Line>
              {queued && <div class="people-note">{queued}</div>}
            </>
          )}
          {weatherBuild && (
            <Line label={L("Стройка сегодня", "Building today")} tone={weatherBuild.pct <= 50 ? "bad" : "warn"}>
              {weatherBuild.pct}
              {L(" %", "%")}
              {weatherBuild.reason ? ` — ${weatherBuild.reason}` : ""}
            </Line>
          )}
          {b.state !== "active" && !(repairing && b.paid && !b.hand && !b.haul) && (culture?<div class="people-note">{L("Материал оплачен.","Material paid.")}{(b.hand??0)>0&&L(` Ручная работа: ${num(b.hand!)} ч.`,` Hand work: ${num(b.hand!)} h.`)}{(b.haul??0)>=0.05&&L(` Подвоз: ${num(b.haul!)} ч.`,` Carting: ${num(b.haul!)} h.`)}</div>:resourcePort.value&&!b.paid?<div class="people-note">{L("Состав и доступность материалов проверяются при начале строительства.","Materials and their availability are checked when construction starts.")}</div>:<SiteMaterials m={siteMaterials(b)} paid={b.paid} hand={b.hand} haul={b.haul} st={stock.value} />)}
          {left > 0 && <SiteLevers siteKey={b.id} />}
        </Section>
      )}
      {(capacity || info?.kind === "house" || (info?.kind === "workplace" && info.service) || output || weatherWork || upgradeNote || dig) && (
        <Section>
          {info?.kind === "house" ? (
            <>
              <Line icon="person" label={L("Жители", "Residents")}>
                {residents} {L("из", "of")} {houseCapacity(b)}
              </Line>
              <Line label={L("Семьи", "Families")}>
                {info.households.length} {L("из", "of")} {homesOf(b)}
              </Line>
              <Line label={L("Нужны товары", "Goods needed")} tone={(snap?.houseGoods?.[b.id] ?? 1) < GOODS_UPGRADE ? "warn" : undefined}>
                {needsAt(b.level)
                  .map((g) => GOOD_NAMES[g].toLowerCase())
                  .join(", ")}
                {snap?.houseGoods?.[b.id] !== undefined && ` · ${L("получено", "served")} ${Math.round(snap.houseGoods[b.id] * 100)} %`}
              </Line>
              <Line icon="value" label={L("Стоимость земли", "Land value")}>
                {info.landValue}
              </Line>
              <Line label={L("Рядом", "Nearby")} tone={info.services.length === 0 ? "warn" : undefined}>
                {info.services.length > 0 ? info.services.map((sid) => SERVICES[sid].name.toLowerCase()).join(", ") : L("ничего из служб", "no services")}
              </Line>
              {upgradable(b) && b.streak > 0 && (
                <div class="people-note">
                  {L("Хороших дней подряд:", "Good days in a row:")} {b.streak} {L("из", "of")} 20
                </div>
              )}
            </>
          ) : (
            capacity && <Line label={L("Вместимость", "Capacity")}>{capacity}</Line>
          )}
          {info?.kind === "workplace" && info.service && (
            <>
              <Line label={L(`Охват ${info.service.reach} м`, `Reach ${info.service.reach} m`)}>
                {info.service.covered} {L("из", "of")} {info.service.houses} {L("домов", "houses")}
              </Line>
              {!!BUILDINGS[info.service.id]?.seats && (
                <Line label={L("Ученики", "Pupils")}>
                  {info.service.pupils} {L("из", "of")} {info.service.seats}
                </Line>
              )}
              {!info.service.working && <div class="prod-warn">{L("Не работает: нет работников", "Not working: no workers")}</div>}
            </>
          )}
          {output && (
            <Line icon={output.icon} label={`${L("Делает", "Makes")}: ${output.name}`}>
              {isFarm(b.template) ? L("вчера собрано", "gathered yesterday") : L("вчера", "yesterday")} {num(output.made)} {output.unit}
            </Line>
          )}
          {weatherWork && (
            <Line label={L("Работа сегодня", "Work today")} tone={weatherWork.pct <= 50 ? "bad" : "warn"}>
              {weatherWork.pct} %{weatherWork.reason ? ` — ${weatherWork.reason}` : ""}
            </Line>
          )}
          {upgradeNote && (
            <div class={upgradeNote.length > 0 ? "people-note" : "insp-ok"}>
              {upgradeNote.length > 0
                ? `${L("Расширение до второго уровня: нет —", "Expansion to level two: no —")} ${upgradeNote.join("; ")}`
                : L(`Расширение до второго уровня: условия выполнены, ${b.streak} из ${SERVICE.upgradeDays} дней подряд`, `Expansion to level two: conditions met, ${b.streak} of ${SERVICE.upgradeDays} days in a row`)}
            </div>
          )}
          {dig && (
            <>
              <Line label={L("Радиус вскрытия", "Opened radius")}>
                {Math.round(dig.r)} {L("из", "of")} {DIG.maxRadius} {L("м", "m")}
              </Line>
              <Line label={L("Вскрыто", "Opened")}>
                {Math.round(revealedArea(dig.r))} {L("м²", "m²")}
              </Line>
              <div class="people-note">
                {L("Находки:", "Finds:")} {dig.foundations} {plural(dig.foundations, "фундамент", "фундамента", "фундаментов", "foundation")}, {dig.pois}{" "}
                {plural(dig.pois, "место", "места", "мест", "place")}, {dig.streets} {plural(dig.streets, "улица", "улицы", "улиц", "street")}
              </div>
            </>
          )}
        </Section>
      )}
      {info?.kind === "workplace" && info.production && hasProduction(b.template, info.production) && (
        <Section title={L("Хозяйство", "Production")}>
          <Production template={b.template} p={info.production} />
        </Section>
      )}
      {BUILDINGS[b.template]?.trades && b.state === "active" && <MarketSummary />}
      {BUILDINGS[b.template]?.seat && b.state === "active" && <HallSummary />}
      {info?.kind === "house" && (
        <Section title={L("Семьи", "Families")}>
          {info.households.length === 0 ? (
            <div class="people-note">{L("Пока пустует", "Empty for now")}</div>
          ) : (
            info.households.map((h) => (
              <div class="household" key={h.id}>
                <div class="household-head">
                  <span>{L(`Семья ${familyGenitive(h.last)}`, `The ${h.last} family`)}</span>
                  <span class={h.mood < 35 ? "prod-warn" : "people-note"}>
                    {moodWord(h.mood)} · {h.mood}
                  </span>
                </div>
                {h.people.map((p) => (
                  <PersonRow view={view} key={p.id} id={p.id} name={p.name} age={p.age} needs={p.needs} problems={p.problems}>
                    {p.role}
                    {p.literate ? L(" · грамотный", " · literate") : p.learn > 0 && L(` · грамотность ${p.learn} %`, ` · literacy ${p.learn}%`)}
                  </PersonRow>
                ))}
              </div>
            ))
          )}
        </Section>
      )}
      {info?.kind === "workplace" && info.capacity > 0 && (
        <Section
          title={L("Работники", "Workers")}
          aside={
            group ? undefined : (
              <b class="insp-sec-count">
                {info.workers.length} {L("из", "of")} {info.capacity}
              </b>
            )
          }
        >
          {group && <StaffControl id={b.id} group={group} jobs={info.capacity} workers={info.workers.length} staff={b.staff} />}
          {info.workers.map((w) => (
            <PersonRow view={view} key={w.id} id={w.id} name={w.name} age={w.age} needs={w.needs} problems={w.problems}>
              {w.idle && L("сейчас на стройке (нет работы) · ", "at a building site now (no job) · ")}
              {w.commute === null ? L("дорога неизвестна", "commute unknown") : L(`дорога ~${Math.round(w.commute)} мин`, `commute ~${Math.round(w.commute)} min`)}
              {typeof w.work === "number" && w.work < 0.95 ? L(` · силы ${Math.round(w.work * 100)} %`, ` · fitness ${Math.round(w.work * 100)}%`) : ""}
            </PersonRow>
          ))}
        </Section>
      )}
      <div class="insp-actions">
        {duplicate && (
          <Button variant="primary" icon="plus" onClick={onDuplicate}>
            {L("Построить ещё", "Build another")}
          </Button>
        )}
        <Button variant="danger" icon="trash" aria-label={L("Снести", "Demolish")} onClick={() => setConfirming(true)}>
          {L("Снести", "Demolish")}
        </Button>
      </div>
      {confirming && (
        <Confirm title={`${L("Снести", "Demolish")}: ${t.name}?`} okLabel={L("Снести", "Demolish")} onOk={onDemolish} onCancel={() => setConfirming(false)}>
          {b.asItWas ? L("Постройка будет утрачена навсегда: восстановить её снова нельзя. Полученные идеи останутся.", "The building will be lost forever and cannot be restored again. Ideas already gained stay.") : occupied ? (info?.kind === "house" ? L("Здесь живут люди, они останутся без дома.", "People live here; they will be left homeless.") : L("Здесь работают люди, они останутся без места.", "People work here; they will lose their jobs.")) : L("Здание будет снесено.", "The building will be demolished.")}
          {b.state !== "planned" && b.paid ? L(" Потраченные материалы не вернутся.", " Materials spent are not returned.") : ""}
        </Confirm>
      )}
    </aside>
  );
}
