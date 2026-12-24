import {Diplomacy} from "./ResourceInspectors";
import {ResourceSupply} from "./ResourceSupply";
import {RealmPicker} from "./RealmPicker";
import {resourcePort} from "./resourcePort";
import {useState} from "preact/hooks";
import { NeighborBarter } from "./NeighborBarter";
import { techOf } from "../sim/tech";
import { signal } from "@preact/signals";
import type { View } from "../view/view";
import { atLeastAsClose, CLOSE_UP_MPP, TOWN_START_MPP, TOWN_VIEW_MPP } from "../view/scale";
import { clearingLogs, isCleared } from "../sim/clearing";
import { calendar } from "../sim/clock";
import { BUILDINGS, JOB_GROUPS, JOB_NAMES, type JobKey, type Priority } from "../sim/buildings";
import { CALL, workHours } from "../sim/levers";
import { SERVICE_LIST } from "../sim/services";
import { INFLOW } from "../sim/attraction";
import type { City } from "../sim/types";
import { massText } from "../sim/units";
import { economy, events, frame, incomingCount, people, roads, services, state, zones } from "../simClient";
import { Icon } from "./Icon";
import { act, Line, plural } from "./InspectorParts";
import { jobNotes, JOB_ICON, PRIORITY_LONG, PRIORITY_SHORT } from "./jobsModel";
import { Button, IconButton, ProgressBar, Segmented, Tabs, type TabItem } from "./kit";
import { closePanel, openPanel, rightPanel } from "./panels";
import { amount, harvestText, pad, roadQueue } from "./topbarModel";
import { effectLines, weatherReason } from "./weatherModel";
import { tabId, tabPanelId } from "./tabSemantics";
import { SEMANTIC_IDS } from "./semanticIds";
import { placesView } from "./placesModel";
import { stopFollowing } from "./follow";
import { openMarket } from "./MarketPanel";
import { openTownhall, hallReady } from "./TownhallPanel";
import { decimal, L } from "../i18n";

type Tab = "people" | "work" | "services" | "events" | "places" | "orders";

const TABS: TabItem<Tab>[] = [
  { id: "people", label: L("Жители", "People") },
  { id: "work", label: L("Работа", "Work") },
  { id: "services", label: L("Службы", "Services") },
  { id: "events", label: L("События", "Events") },
  { id: "places", label: L("Места", "Places") },
];
// «Приказы» is no section of its own: it opens the town hall window, and stays shut until a town hall stands.
const ORDERS = L("Приказы", "Orders");

const tab = signal<Tab>("people");

export function openTownPlaces(): void {
  tab.value = "places";
  openPanel("town");
}

const families = (n: number) => plural(n, "семья", "семьи", "семей", "family", "families");
const PRIORITIES: Priority[] = [0, 1, 2, 3];
const PRIORITY_OPTIONS = PRIORITIES.map((id) => ({ id, label: PRIORITY_SHORT[id], title: PRIORITY_LONG[id] }));

// One job group: workers and places, and the hiring priority. Construction has no places: its priority sets the floor of builders.
function JobRow({ k, text, hint }: { k: JobKey; text: string; hint?: string }) {
  const value = state.value?.levers.jobs?.[k] ?? 2;
  return (
    <div class="job-row">
      <div class="job-head">
        <Icon name={JOB_ICON[k]} size={18} />
        <span>{JOB_NAMES[k]}</span>
        <span class="job-count">{text}</span>
      </div>
      <Segmented options={PRIORITY_OPTIONS} value={value} label={`${L("Приоритет", "Priority")}: ${JOB_NAMES[k].toLowerCase()}`} onChange={(priority) => act({ type: "setJobPriority", group: k, priority })} />
      {hint && <div class="people-note">{hint}</div>}
    </div>
  );
}

// «Работа»: priorities of the job groups and of construction, who is without work and why places stay empty.
function JobsBlock() {
  const p = people.value;
  const r = p?.jobs;
  if (!p || !r) return null;
  const notes = jobNotes(r);
  const drafted = r.drafted > 0 ? L(`, из них ${r.drafted} сняты с работы`, `, ${r.drafted} of them taken off their jobs`) : "";
  const floorHint = !r.construction ? L("Строить пока нечего", "Nothing to build yet") : r.floor > 0 ? L(`Не меньше ${r.floor} ${plural(r.floor, "строителя", "строителей", "строителей")}${drafted}`, `At least ${r.floor} ${plural(r.floor, "", "", "", "builder")}${drafted}`) : L("Строят только те, у кого нет работы", "Only those without jobs build");
  return (
    <div class="rs-list" role="group" aria-label={L("Приоритеты работ", "Work priorities")}>
      {JOB_GROUPS.map((k) => {
        const g = r.groups.find((x) => x.key === k)!;
        return <JobRow key={k} k={k} text={`${g.workers} ${L("из", "of")} ${g.places}${g.open > 0 ? `, ${L("свободно", "open")} ${g.open}` : ""}`} />;
      })}
      <JobRow k="build" text={L(`строителей ${p.builders}`, `builders ${p.builders}`)} hint={floorHint} />
      {notes.map((n) => (
        <div class="people-note" key={n}>
          {n}
        </div>
      ))}
    </div>
  );
}



const pct = (v: number) => `${Math.round(v * 100)}${L(" %", "%")}`;

// Why families come, or do not: the score, its parts and the inflow it brings now.
function AttractionBlock() {
  const s = state.value;
  if (!s?.attraction || !s.inflow) return null;
  const a = s.attraction;
  const { free, perDay } = s.inflow;
  const rate = perDay < 0.01 ? L("никто", "no one") : perDay >= 1 ? L(`около ${decimal(perDay.toFixed(1))} семьи в день`, `about ${decimal(perDay.toFixed(1))} families a day`) : L(`одна семья в ${Math.round(1 / perDay)} дн.`, `one family in ${Math.round(1 / perDay)} d`);
  const why = free === 0 ? L("Свободных домов нет: новые семьи не едут", "No free homes: new families do not come") : a.food <= 0 ? L("Еды не хватит до урожая: новые семьи не едут", "The food will not last until the harvest: new families do not come") : null;
  return (
    <>
      <Line label={L("Привлекательность", "Attractiveness")}>{pct(a.score)}</Line>
      <Line label={L("Приезжают", "Arrivals")}>{rate}</Line>
      <div class="people-note">
        {L(
          `Еда до урожая ${pct(a.food)} (умножает остальное) · настроение ${pct(a.mood)} · работа ${pct(a.jobs)} · службы у домов ${pct(a.services)} · свободных домов ${free}`,
          `Food until the harvest ${pct(a.food)} (multiplies the rest) · mood ${pct(a.mood)} · jobs ${pct(a.jobs)} · services at the houses ${pct(a.services)} · free homes ${free}`,
        )}
      </div>
      {why && <div class="prod-warn">{why}</div>}
      <div class="people-note">
        {L(
          `При полной привлекательности и свободных домах: до ${decimal(a.cap.toFixed(1))} семьи в день. С ростом города приток растёт всё медленнее (не больше ${INFLOW.max}), дальше город растёт рождениями.`,
          `At full attractiveness with free homes: up to ${decimal(a.cap.toFixed(1))} families a day. As the town grows the inflow grows ever slower (at most ${INFLOW.max}); beyond that the town grows by births.`,
        )}
      </div>
    </>
  );
}

// A call for settlers: food and goods for a family that comes within a day.
function CallSettlers() {
  const block = state.value?.callBlock ?? null;
  return (
    <div class="orders-row">
      <Button aria-label={L("Призвать поселенцев", "Call settlers")} disabled={block !== null} onClick={() => act({ type: "callSettlers" })}>
        {L("Призвать поселенцев", "Call settlers")}
      </Button>
      <span class={block ? "people-note" : "hud-date"}>{block ?? L(`Стоит ${CALL.food} кг еды и ${CALL.goods} шт одежды, посуды или утвари`, `Costs ${CALL.food} kg of food and ${CALL.goods} pieces of clothing, dishes or furnishings`)}</span>
    </div>
  );
}

function PeopleTab() {
  const p = people.value;
  const sv = services.value;
  const eco = economy.value;
  const log = events.value;
  const births = log.filter((e) => e.kind === "birth").length;
  const deaths = log.filter((e) => e.kind === "death").length;
  if (!p) return <div class="people-note">{L("Пока нет данных", "No data yet")}</div>;
  return (
    <div class="rs-list">
      <Line icon="person" label={L("Жителей", "Residents")}>
        {p.pop} ({L("взрослых", "adults")} {p.adults}, {L("детей", "children")} {p.children})
      </Line>
      <Line label={L("Семей", "Families")}>{p.households}</Line>
      {eco?.admin && (
        <Line label={L("Управление", "Administration")}>
          {L(`${eco.admin.pop} из ${Math.round(eco.admin.capacity)} жителей`, `${eco.admin.pop} of ${Math.round(eco.admin.capacity)} residents`)}
          {eco.admin.factor < 1 ? L(` · работа −${Math.round((1 - eco.admin.factor) * 100)} %`, ` · work −${Math.round((1 - eco.admin.factor) * 100)}%`) : ""}
        </Line>
      )}
      {eco?.admin && eco.admin.factor < 1 && <div class="prod-warn">{L("Перегрузка управления: нужна ратуша или районная управа с писарями", "The administration is overloaded: a town hall or a district office with clerks is needed")}</div>}
      <Line icon="tent" label={L("Без постоянного дома", "Without permanent homes")}>
        {p.tents}
      </Line>
      {p.tents > 0 && <div class="prod-warn">{L("Палатки и шалаши не дают мест для переселенцев, а их скопление ухудшает настроение соседей.", "Tents and lean-tos do not make room for newcomers. Clusters lower the mood of nearby households.")}</div>}
      <Line label={L("В пути", "On the way")}>{incomingCount.value > 0 ? `${incomingCount.value} ${families(incomingCount.value)}` : L("никого", "no one")}</Line>
      <AttractionBlock />
      <CallSettlers />
      {sv && sv.houses > 0 && <Line label={L("Грамотные", "Literate")}>{Math.round(sv.literate * 100)}{L(" % взрослых", "% of adults")}</Line>}
      {eco && eco.avgMood > 0 && (
        <Line icon="mood" label={L("Настроение", "Mood")}>
          {Math.round(eco.avgMood)} {L("из", "of")} 100
        </Line>
      )}
      <Line label={L("Сытость", "Food")}>
        {Math.round(p.needs.avg.food)} {L("из", "of")} 100{p.needs.starving > 0 ? ` · ${L("голодают", "starving")} ${p.needs.starving}` : ""}
      </Line>
      <Line label={L("Отдых", "Rest")}>
        {Math.round(p.needs.avg.rest)} {L("из", "of")} 100{p.needs.tired > 0 ? ` · ${L("не высыпаются", "not sleeping enough")} ${p.needs.tired}` : ""}
      </Line>
      <Line label={L("Общение", "Company")}>
        {Math.round(p.needs.avg.social)} {L("из", "of")} 100{p.needs.lonely > 0 ? ` · ${L("одиноки", "lonely")} ${p.needs.lonely}` : ""}
      </Line>
      <Line label={L("Тепло", "Warmth")}>
        {Math.round(p.needs.avg.warmth)} {L("из", "of")} 100{p.needs.freezing > 0 ? ` · ${L("мёрзнут", "freezing")} ${p.needs.freezing}` : ""}
      </Line>
      <Line label={L("Силы к работе", "Fitness for work")}>{Math.round(p.needs.work * 100)}{L(" %", "%")}</Line>
      {sv && sv.houses > 0 && <Line label={L("Земля, в среднем", "Average land value")}>{Math.round(sv.avgLandValue)}</Line>}
      {sv && sv.level2 > 0 && <Line label={L("Дома 2-го уровня", "Level 2 houses")}>{sv.level2}</Line>}
      <Line label={L("Рождений и смертей", "Births and deaths")}>
        {births} {L("и", "and")} {deaths}
      </Line>
      <div class="people-note">{L("Рождения и смерти считаются по последним записям журнала событий.", "Births and deaths are counted from the latest entries of the event log.")}</div>
    </div>
  );
}

// What the weather takes from the town today: the two big factors, fuel and food. Visible without hovering the chip.
function WeatherBlock() {
  const ws = state.value?.weather;
  const lines = effectLines(ws, economy.value);
  if (lines.length === 0) return null;
  const reason = weatherReason(ws);
  return (
    <>
      <h3 class="rs-sub">{L("Погода", "Weather")}</h3>
      <div class="rs-list">
        {lines.map((l) => (
          <Line key={l.key} label={l.label} tone={l.tone}>
            {l.value}
          </Line>
        ))}
        {reason && <div class="people-note">{L("Сейчас:", "Now:")} {reason}</div>}
      </div>
    </>
  );
}

function WorkTab({ city, view }: { city: City; view: View }) {
  const p = people.value;
  const eco = economy.value;
  const z = zones.value;
  const lv = state.value?.levers;
  const { cut, queue, remaining } = roadQueue(roads.value);
  const hours = workHours(lv);
  let fieldArea = 0;
  for (const f of z?.fields ?? []) fieldArea += f.area;
  let fieldLine: string | null = null;
  if (eco && eco.fields.assignedHa > 0) {
    if (eco.fields.window === "sowing") fieldLine = L(`Сев: ${Math.round(eco.fields.sown * 100)} %`, `Sowing: ${Math.round(eco.fields.sown * 100)}%`);
    else if (eco.fields.window === "harvest") fieldLine = L(`Уборка урожая: ${massText(eco.fields.reaped)} из ${massText(eco.fields.expected)}`, `Harvest: ${massText(eco.fields.reaped)} of ${massText(eco.fields.expected)}`);
  }
  // The year's grain, in the barn and still standing: the figure the harvest week is measured against all year long.
  // The harvest window has its own line above, so this one steps aside while it runs.
  const harvestLine = eco && eco.fields.window !== "harvest" && eco.harvest.potential > 0 ? harvestText(eco.harvest) : null;
  const clearing = (state.value?.clearings ?? []).filter((c) => !isCleared(c));
  const clearLabor = clearing.reduce((a, c) => a + c.labor, 0);
  const clearLine =
    clearing.length > 0
      ? `${Math.floor((clearing.reduce((a, c) => a + c.done, 0) / clearLabor) * 100)}${L(" %, брёвна", "%, logs")} +${amount(clearing.reduce((a, c) => a + (clearingLogs(c.area, c.forest) * c.done) / c.labor, 0))} ${L("из", "of")} ${amount(clearing.reduce((a, c) => a + clearingLogs(c.area, c.forest), 0))} ${L("м³", "m³")}`
      : null;
  if (!p) return <div class="people-note">{L("Пока нет данных", "No data yet")}</div>;
  return (
    <div class="rs-list">
      <JobsBlock />
      <WeatherBlock />
      <h3 class="rs-sub">{L("Занятость", "Employment")}</h3>
      <Line label={L("Работают", "Working")}>{p.employed}</Line>
      <Line label={L("На стройке", "Building")}>{p.builders}</Line>
      <Line label={L("Без работы", "Without work")}>{p.unemployed}</Line>
      {p.inClass > 0 && <Line label={L("В школе", "At school")}>{p.inClass}</Line>}
      <Line label={L("Дорога на работу", "Commute")}>{p.employed > 0 ? `~${Math.round(p.avgCommute)} ${L("мин", "min")}` : "—"}</Line>
      <Line label={L("Рабочий день", "Workday")}>
        {pad(hours.start)}–{pad(hours.end)}
      </Line>
      {queue > 0 && (
        <Line label={L("Дороги в очереди", "Roads queued")}>
          {queue} {plural(queue, "участок", "участка", "участков", "section")}, {p.builders > 0 ? L(`~${Math.ceil(remaining / p.builders)} ч работы`, `~${Math.ceil(remaining / p.builders)} h of work`) : L("некому строить", "no one to build")}
        </Line>
      )}
      {fieldLine && <Line icon="field" label={L("Поля", "Fields")}>{fieldLine}</Line>}
      {harvestLine && <Line icon="field" label={L("Урожай этого года", "This year's harvest")}>{harvestLine}</Line>}
      {clearLine && <Line icon="clearing" label={L("Вырубка", "Clearing")}>{clearLine}</Line>}
      {cut.size > 0 && (
        <div class="hud-warn rs-warn">
          <Icon name="warning" size={16} /> {L("Отрезано от лагеря:", "Cut off from the camp:")} {cut.size} {plural(cut.size, "участок", "участка", "участков", "road section")}{L(" дорог. Их не построят: ведите дорогу от лагеря или от готовой дороги.", ". They won’t be built: lead a road from the camp or from a finished road.")}{" "}
          <button type="button" class="link" onClick={() => view.flyTo({ center: [city.lng, city.lat], mpp: atLeastAsClose(view.metersPerPixel(), TOWN_VIEW_MPP) })}>
            {L("К лагерю", "To the camp")}
          </button>
        </div>
      )}
      <div class="people-note">{L("Поля:", "Fields:")} {decimal((fieldArea / 10000).toFixed(1))} {L("га", "ha")}</div>
    </div>
  );
}

function ServicesTab() {
  const sv = services.value;
  if (!sv || sv.houses === 0) return <div class="people-note">{L("Служб пока нет: когда построят дома, здесь появится охват.", "No services yet: coverage will show here once houses are built.")}</div>;
  return (
    <div class="rs-list">
      <div class="people-note">{L("Дома в охвате (из", "Houses covered (of")} {sv.houses})</div>
      {SERVICE_LIST.map((s) => (
        <div class="demand-card" key={s.id}>
          <Line label={s.name}>
            {sv.covered[s.id]} {L("из", "of")} {sv.houses}
          </Line>
          <ProgressBar value={sv.houses > 0 ? sv.covered[s.id] / sv.houses : 0} label={`${L("Охват", "Coverage")}: ${s.name.toLowerCase()}`} />
        </div>
      ))}
      <Line label={L("Грамотные", "Literate")}>{Math.round(sv.literate * 100)}{L(" % взрослых", "% of adults")}</Line>
    </div>
  );
}

// A map destination takes over from the resident-follow camera.
export function flyToTownLocation(view: View, lng: number, lat: number, mpp = TOWN_START_MPP): void {
  stopFollowing();
  view.flyTo({ center: [lng, lat], mpp });
}

function Neighbors({ city, view }: { city: City; view: View }) {
  const region = state.value?.region;
  return (
    <section class="rs-list" aria-label={L("Соседние поселения", "Neighboring settlements")}>
      <h3 class="rs-sub">{L("Соседние поселения", "Neighboring settlements")}</h3>
      {!region ? <p class="people-note">{L("Карта соседей пока недоступна.", "The map of neighbors is not available yet.")}</p> : region.neighbors.length === 0 ? (
        <p class="people-note">{L("Подходящих мест для поселений поблизости нет.", "No suitable settlement sites nearby.")}</p>
      ) : (
        <>
          <NeighborBarter region={region}/>
          {region.neighbors.map((n) => (
            <div class="orders-row" key={n.id}>
              <div>
                <strong>{L(...n.name)}</strong>
                {n.scene && <div class="people-note">{L(`Построек: ${Object.keys(n.scene.buildings).length} · технологий: ${n.scene.techs.length}`, `Buildings: ${Object.keys(n.scene.buildings).length} · technologies: ${n.scene.techs.length}`)}{n.scene.activeTech && ` · ${L("Изучают", "Researching")}: ${techOf(n.scene.activeTech)?.name ?? n.scene.activeTech}`}</div>}
                <div class="people-note">{n.form === "monarchy" ? L("Монархия", "Monarchy") : L("Республика", "Republic")}{L(` · жителей: ${n.population}`, ` · population: ${n.population}`)}</div>
              </div>
              <Button aria-label={L(`На карте: ${n.name[0]}`, `On the map: ${n.name[1]}`)} onClick={() => flyToTownLocation(view, n.lng, n.lat)}>{L("На карте", "On the map")}</Button>
            </div>
          ))}
          <Button onClick={() => flyToTownLocation(view, city.lng, city.lat, TOWN_VIEW_MPP)}>{L("Вернуться домой", "Back home")}</Button>
        </>
      )}
    </section>
  );
}

// How recognisable the dug places are again, and the old streets on their way to getting their names back.
function PlacesTab() {
  const st = state.value;
  if (!st || st.finds.foundations.length === 0) return <div class="people-note">{L("Раскопов пока нет: старые места появятся здесь, когда откроются фундаменты.", "No digs yet: old places will show here once foundations are uncovered.")}</div>;
  const { places, streets } = placesView(st);
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <div class="rs-list">
      <div class="people-note">{L("Место узнаётся по доле старых фундаментов (по площади), на которых снова стоят здания. Каждая четверть даёт награду один раз.", "A place is recognised by the share of its old foundations (by area) that carry buildings again. Each quarter gives a reward once.")}</div>
      {places.map((p) => (
        <div class="demand-card" key={p.digId}>
          <Line label={p.name}>{pct(p.share)}</Line>
          <ProgressBar value={p.share} label={`${L("Узнаваемость", "Recognisability")}: ${p.name}`} />
          {p.next ? <div class="people-note">{L(`При ${pct(p.next.at)}: ${p.next.reward}`, `At ${pct(p.next.at)}: ${p.next.reward}`)}</div> : <div class="people-note">{L("Место узнаётся целиком", "The place is whole again")}</div>}
        </div>
      ))}
      {streets.length > 0 && <div class="people-note">{L("Улица получает имя назад, когда все её дома стоят на старых фундаментах, а дорога идёт по старой линии.", "A street gets its name back once all its houses stand on their old foundations and a road runs on its old line.")}</div>}
      {streets.map((t) => (
        <div class="demand-card" key={t.id}>
          <Line label={t.name}>{t.restored ? L("имя возвращено", "name restored") : L(`дома ${t.built} из ${t.houses} · дорога ${pct(t.road)}`, `houses ${t.built} of ${t.houses} · road ${pct(t.road)}`)}</Line>
          {(t.numbers.total > 0 || t.household.total > 0) && (
            <div class="people-note">
              {[t.numbers.total > 0 ? L(`номера домов: ${t.numbers.found} из ${t.numbers.total}`, `house numbers: ${t.numbers.found} of ${t.numbers.total}`) : "", t.household.total > 0 ? L(`утварь улицы: ${t.household.found} из ${t.household.total} домов`, `the street's household: ${t.household.found} of ${t.household.total} houses`) : ""].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function EventsTab({ view }: { view: View }) {
  const list = events.value.slice().reverse();
  const fl = frame.value;
  if (list.length === 0) return <div class="people-note">{L("Пока тихо", "All quiet so far")}</div>;
  return (
    <ul class="rs-events">
      {list.map((e) => {
        const c = calendar(e.at);
        const pos = e.pos;
        return (
          <li key={`${e.at}:${e.text}`}>
            <span class="event-at">
              {L("г", "Y")}{c.year} {L("д", "D")}{c.dayOfYear}
            </span>{" "}
            {pos && fl ? (
              <button type="button" class="link event-go" title={L("Показать на карте", "Show on the map")} onClick={() => view.flyTo({ center: fl.toLngLat(pos[0], pos[1]), mpp: atLeastAsClose(view.metersPerPixel(), CLOSE_UP_MPP) })}>
                {e.text}
              </button>
            ) : (
              e.text
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Town panel (right slot): people, work and demand, services, events, places; «Приказы» opens the town hall.
export function TownPanel({ city, view }: { city: City; view: View }) {
  const [realm,setRealm]=useState("");
  const port=resourcePort.value;
  if (rightPanel.value !== "town") return null;
  return (
    <aside class="rs-panel town-panel panel" id={SEMANTIC_IDS.townPanel} aria-label={L("Город", "Town")}>
      <div class="insp-head">
        <span class="insp-ic">
          <Icon name="town" size={28} />
        </span>
        <div class="insp-title">
          <h2>{city.name}</h2>
          <span class="insp-sub">{L("Город", "Town")}</span>
        </div>
        <IconButton icon="close" size={16} label={L("Закрыть", "Close")} onClick={closePanel} />
      </div>
      <Tabs
        tabs={[...TABS, { id: "orders", label: ORDERS, disabled: !hallReady(), title: hallReady() ? L("Открыть ратушу", "Open the town hall") : L("Приказы отдаются из ратуши: сначала постройте её", "Orders are given from the town hall: build one first") }]}
        active={tab.value}
        onChange={(id) => (id === "orders" ? openTownhall("orders") : (tab.value = id))}
        label={L("Разделы города", "Town sections")}
        idPrefix="town"
      />
      <div class="rs-body" role="tabpanel" id={tabPanelId("town", tab.value)} aria-labelledby={tabId("town", tab.value)}>
        {tab.value === "people" && <PeopleTab />}
        {tab.value === "work" && <WorkTab city={city} view={view} />}
        {tab.value === "services" && <ServicesTab />}
        {tab.value === "events" && <EventsTab view={view} />}
        {tab.value === "places" && <>{port?<><RealmPicker port={port} view={view} value={realm} choose={setRealm} post/>{port.market&&Object.values(state.value?.buildings??{}).some(b=>b.state==="active"&&BUILDINGS[b.template]?.trades)&&<Button onClick={openMarket}>{L("Открыть рынок","Open the market")}</Button>}<Diplomacy port={port}/><ResourceSupply port={port}/></>:<Neighbors city={city} view={view} />}<PlacesTab /></>}
      </div>
    </aside>
  );
}
