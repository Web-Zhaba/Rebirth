import { play } from "../ui/sound";
import { roomText } from "../ui/buildMenu";
import type { View, ViewPointer } from "../view/view";
import { effect, untracked } from "@preact/signals";
import { BUILDINGS, isFarm, materialsOf, scaledJobs, storeRoom, type BuildingTemplate } from "../sim/buildings";
import { centroid, DIG } from "../sim/excavation";
import { FIELD, fieldCentroid, haOf } from "../sim/fields";
import { foundationBuilding, foundationIndex, foundationKindText, lotRing, usesFoundation } from "../sim/foundationLots";
import { BLOCK_REASON, canPlace, canPlaceIn, checkFoundationPlacement, placeCtx, previewBuilding } from "../sim/growth";
import { previewServiceCoverage } from "../sim/coverage";
import { lotFront } from "../sim/people";
import { isService, SERVICES } from "../sim/services";
import type { Site, LotCell } from "../sim/types";
import { lockReason } from "../sim/tech";
import { cellCorners } from "../sim/zones";
import { canEditRegionalRoad, findRegionalSegment, REGIONAL_TOO_FAR } from "../sim/regionalRoadAccess";
import { buildingSet, frame, sendCmd, state, zones } from "../simClient";
import { cachedSite, NO_SITE, siteAt } from "../world/site";
import { NO_FRONTAGE, previewPolygon, unsnappedFootprint } from "./lotPreview";
import { costText } from "./buildCost";
import { placementCursor } from "./contextModel";
import { coveragePreviewText } from "./coveragePreviewModel";
import { flash, isPlaceTool, isStrokeTool, BUILD_MAX_MPP, placeReach, placeTemplate, siteRadius, setSpacePan, syncPan, tool, type PlaceTool } from "./tools";
import { decimal, L, plural } from "../i18n";

const MAX_SNAP_M = 24; // how far from the cursor the first cell of the lot may be
const BUCKET = 16;
const SAMPLE_DELAY_MS = 150; // the cursor must rest on a lot before its terrain is sampled
const CIRCLE_STEPS = 64;

type Pt = [number, number];
const bucketKey = (bx: number, by: number) => bx * 65536 + by;
const empty = (): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [] });
const pct = (v: number) => `${Math.round(v * 100)} %`;
const gaText = (ha: number) => decimal(ha.toFixed(1));

interface Verdict {
  ok: boolean;
  pending: boolean; // terrain still being sampled
  text: string;
  footprint: Pt[];
  center: Pt;
  edge: number;
  side: 1 | -1;
  i: number;
  radius: number | undefined; // site radius of the template
  front: Pt | null; // door of the lot, for the reach preview of services
  blocked?: LotCell;
  foundationId?: string; // the lot is this old foundation, not cells along a road
}

// Lot hover and placement of the six player-built buildings.
export function attachPlaceTool(view: View): void {
  const label = document.createElement("div");
  label.className = "road-label";
  label.hidden = true;
  view.container.appendChild(label);

  let cursor: { x: number; y: number } | null = null; // px
  let local: Pt | null = null; // m
  let busy = false;
  let spaceDown = false;
  let timer = 0;
  let raf = 0;
  let action = 0;
  let survey: { key: string; phase: "queued" | "running" | "failed" } | null = null;
  let ctx: ReturnType<typeof placeCtx> | undefined;
  let tapped: string | null = null; // touch: the lot the last tap previewed; a second tap on it places

  const setLabel = (text: string | null, mood: "" | "bad" | "pending" = "") => {
    label.className = mood ? `road-label is-${mood}` : "road-label";
    if (text === null || !cursor) {
      label.hidden = true;
      return;
    }
    label.hidden = false;
    label.textContent = text;
    label.style.transform = `translate(${cursor.x + 16}px, ${cursor.y + 16}px)`;
  };

  const clearOverlay = () => {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    timer = raf = 0;
    survey = null;
    view.overlay("place-lot").setData(empty());
    view.overlay("place-radius").setData(empty());
    placeReach.value = null;
    setLabel(null);
  };

  const active = (): PlaceTool | null => {
    const t = tool.value;
    return t && isPlaceTool(t) && !isStrokeTool(t) ? t : null; // houses, workshops and shops go in strokes (strokeTool.ts)
  };

  // ----- cell lookup (rebuilt when the lot cells change) -----
  let indexFor: unknown = null;
  let byKey = new Map<string, LotCell>();
  let starts = new Map<number, LotCell[]>(); // depth-0 cells, any block state
  const lookup = () => {
    const z = zones.value;
    if (indexFor !== z) {
      indexFor = z;
      byKey = new Map();
      starts = new Map();
      for (const c of z?.cells ?? []) {
        byKey.set(c.key, c);
        if (c.depth !== 0) continue;
        const k = bucketKey(Math.floor(c.cx / BUCKET), Math.floor(c.cy / BUCKET));
        const list = starts.get(k);
        if (list) list.push(c);
        else starts.set(k, [c]);
      }
    }
  };
  const nearestStart = (x: number, y: number): LotCell | null => {
    lookup();
    let best: LotCell | null = null;
    let bestD = MAX_SNAP_M;
    for (let bx = Math.floor((x - bestD) / BUCKET); bx <= Math.floor((x + bestD) / BUCKET); bx++) {
      for (let by = Math.floor((y - bestD) / BUCKET); by <= Math.floor((y + bestD) / BUCKET); by++) {
        for (const c of starts.get(bucketKey(bx, by)) ?? []) {
          const d = Math.hypot(c.cx - x, c.cy - y);
          if (d <= bestD) {
            bestD = d;
            best = c;
          }
        }
      }
    }
    return best;
  };

  // ----- evaluation -----
  const siteText = (id: PlaceTool, site: Site, t: BuildingTemplate, center: Pt): string => {
    if (t.produce && "wildFood" in t.produce && t.produce.wildFood) return L("Дикоросы в радиусе лагеря", "Wild plants within the camp's reach");
    if (t.needs?.forest !== undefined) return L(`Лес вокруг: ${pct(site.forest)}`, `Forest around: ${pct(site.forest)}`);
    if (t.needs?.water !== undefined) return L(`Вода рядом: ${pct(site.water)}`, `Water nearby: ${pct(site.water)}`);
    if (isFarm(t.id)) {
      let n = 0;
      let ha = 0;
      for (const f of zones.value?.fields ?? []) {
        const [fx, fy] = fieldCentroid(f);
        if (Math.hypot(fx - center[0], fy - center[1]) <= FIELD.radius) {
          n++;
          ha += haOf(f);
        }
      }
      return n > 0 ? L(`${t.name} · поля рядом: ${n} (${gaText(ha)} га)`, `${t.name} · fields nearby: ${n} (${gaText(ha)} ha)`) : L(`${t.name} · полей рядом нет`, `${t.name} · no fields nearby`);
    }
    if (isService(id)) return L(`${t.name} · охват ${SERVICES[id].reach} м по дорогам`, `${t.name} · reach ${SERVICES[id].reach} m by road`);
    return t.name;
  };

  // The cursor on an old foundation: the building would take the foundation's own shape.
  const onFoundation = (id: PlaceTool, x: number, y: number): Verdict | null => {
    const st = state.value;
    const t = BUILDINGS[placeTemplate(id)];
    if (!st || !usesFoundation(t)) return null;
    const fd = foundationIndex(st.finds.foundations).at(x, y);
    if (!fd) return null;
    const locked = lockReason(st, t.zone) ?? lockReason(st, t.id);
    const check = locked ? { ok: false as const, reason: locked } : checkFoundationPlacement(st, t, fd);
    const base = { footprint: lotRing(fd), center: centroid(fd.ring), edge: -1, side: 1 as const, i: -1, radius: undefined, foundationId: fd.id };
    const kind = foundationKindText(fd, t);
    if (!check.ok) return { ...base, front: null, ok: false, pending: false, text: kind ? `${check.reason}\n${kind}` : check.reason };
    let detail = siteText(id, NO_SITE, t, base.center);
    if (isService(id)) detail += `\n${coveragePreviewText(previewServiceCoverage(st, id, check.door[0], check.door[1]))}`;
    // The building grows with the foundation: its floors, its crew or storage and its cost.
    const b = foundationBuilding(t, fd, check.door, 0, 0, st.progress);
    const jobs = scaledJobs(t.jobs, b);
    const room = roomText(storeRoom(b));
    const holds = room ? L(`вмещает ${room}`, `holds ${room}`) : jobs > 0 ? `${jobs} ${plural(jobs, "рабочее место", "рабочих места", "рабочих мест", "job")}` : "";
    const old = b.floors ?? 1;
    const floors = old > 1 ? (b.level < old ? L(` · этажей ${b.level} из ${old}`, ` · floors ${b.level} of ${old}`) : L(` · этажей ${old}`, ` · ${old} floors`)) : "";
    const size = L(`Старый фундамент ${Math.round(fd.area)} м²`, `Old foundation ${Math.round(fd.area)} m²`) + floors + (holds ? ` · ${holds}` : "");
    return { ...base, front: check.door, ok: true, pending: false, text: [detail, size, kind, costText(b.labor, materialsOf(b))].filter(Boolean).join("\n") };
  };

  const evaluate = (id: PlaceTool, x: number, y: number): Verdict | null => {
    const st = state.value;
    const f = frame.value;
    const onOld = onFoundation(id, x, y);
    if (onOld) return onOld;
    const c0 = nearestStart(x, y);
    if (!st || !f) return null;
    const template = placeTemplate(id);
    const t = BUILDINGS[template];
    const locked = lockReason(st, t.zone) ?? lockReason(st, t.id);
    if (!c0) return { ok: false, pending: false, text: locked ?? (t.foundationOnly ? L("Нужен старый фундамент", "An old foundation is required") : NO_FRONTAGE),
      footprint: unsnappedFootprint(t, [x, y]), center: [x, y], edge: -1, side: 1, i: -1, radius: undefined, front: null };
    const b = previewBuilding(t, c0);
    const center: Pt = [b.lot.cx, b.lot.cy];
    const front = lotFront(b);
    const wildFood = t.produce && "wildFood" in t.produce && t.produce.wildFood;
    const radius = wildFood && st.weather.site ? undefined : siteRadius(template);
    const known = radius === undefined ? NO_SITE : cachedSite(f, center[0], center[1], radius, st.clearings);
    const site = known ?? { forest: 1, water: 1, rock: 0 };
    const base = { footprint: b.footprint, center, edge: c0.edge, side: c0.side, i: c0.i, radius, front };
    let blocked: LotCell | undefined;
    ctx ??= placeCtx(st);
    const check = locked ? { ok: false as const, reason: locked } : canPlaceIn(ctx, st, t, c0.edge, c0.side, c0.i, site, false, (c) => { blocked = c; });
    if (!check.ok) {
      const pending = blocked?.block === "pending" || check.reason === L("Ожидается разведка растительности", "Plant survey is not ready yet");
      return { ...base, blocked, ok: false, pending, text: check.reason };
    }
    if (!known && radius !== undefined) {
      const key = `${template}:${c0.key}:${st.clearings.length}`;
      if (survey?.key !== key) {
        clearTimeout(timer);
        const current: NonNullable<typeof survey> = { key, phase: "queued" };
        survey = current;
        timer = window.setTimeout(() => {
          current.phase = "running";
          siteAt(f, center[0], center[1], radius, st.clearings).then(() => {
            if (survey === current) schedule();
          }, () => {
            current.phase = "failed";
            if (survey === current) schedule();
          });
        }, SAMPLE_DELAY_MS);
      }
      if (survey?.phase === "failed") return { ...base, ok: true, pending: true, text: L("Нет данных о местности. Кликните, чтобы повторить", "No terrain data. Click to retry") };
      return { ...base, ok: true, pending: true, text: BLOCK_REASON.pending };
    }
    let detail = siteText(id, site, t, center);
    if (isService(id) && front) detail += `\n${coveragePreviewText(previewServiceCoverage(st, id, front[0], front[1]))}`;
    return { ...base, ok: true, pending: false, text: `${detail}\n${costText(t.labor, t.materials)}` };
  };

  const draw = (id: PlaceTool, v: Verdict | null) => {
    const f = frame.value;
    if (!f) return;
    // Services show the road edges they would reach from this lot (only when the lot is allowed).
    if (v && v.ok && v.front && isService(id)) {
      const cur = placeReach.value;
      const [x, y] = v.front;
      if (!cur || cur.x !== x || cur.y !== y) placeReach.value = { x, y, range: SERVICES[id].reach, color: SERVICES[id].color };
    } else if (placeReach.value) placeReach.value = null;
    if (!v) {
      view.overlay("place-lot").setData(empty());
      view.overlay("place-radius").setData(empty());
      return;
    }
    const features = [previewPolygon(f, v.footprint, { ok: v.ok, pending: v.pending })];
    if (v.blocked) features.push(previewPolygon(f, cellCorners(v.blocked), { blocker: true, pending: v.pending }));
    view.overlay("place-lot").setData({ type: "FeatureCollection", features });
    // Circle of the site: the land a woodcutter or a fisher samples (none on an old foundation), the fields a farm can work.
    const rules = BUILDINGS[placeTemplate(id)];
    const r = id === DIG.template ? DIG.startRadius : rules?.needs ? (v.radius ?? rules.reach) : rules?.reach;
    if (r === undefined || v.edge < 0 && !v.foundationId) {
      view.overlay("place-radius").setData(empty());
      return;
    }
    const pts: Pt[] = [];
    for (let k = 0; k < CIRCLE_STEPS; k++) {
      const a = (k / CIRCLE_STEPS) * 2 * Math.PI;
      pts.push([v.center[0] + r * Math.cos(a), v.center[1] + r * Math.sin(a)]);
    }
    view.overlay("place-radius").setData({
      type: "FeatureCollection",
      features: [previewPolygon(f, pts)],
    });
  };

  function refresh(): void {
    raf = 0;
    const id = active();
    if (!id || !local) return;
    if (view.metersPerPixel() > BUILD_MAX_MPP) {
      draw(id, null);
      setLabel(L("Приблизьте карту", "Zoom in on the map"));
      return;
    }
    const v = evaluate(id, local[0], local[1]);
    if (!v) {
      const f = frame.value;
      const st = state.value;
      const seg = f && st?.region ? findRegionalSegment(st.region, f, local[0], local[1], MAX_SNAP_M, true) : null;
      if (seg && st) {
        const ok = canEditRegionalRoad(st, (seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2);
        draw(id, null);
        view.canvas.style.cursor = placementCursor(true, ok ? "ok" : "bad");
        setLabel(ok ? L("Нажмите, чтобы занять дорогу для застройки", "Click to use this road for building") : REGIONAL_TOO_FAR(), ok ? "" : "bad");
        return;
      }
    }
    draw(id, v);
    view.canvas.style.cursor = placementCursor(true, v ? (v.pending ? "pending" : v.ok ? "ok" : "bad") : "none");
    setLabel(v?.text ?? NO_FRONTAGE, v?.pending ? "pending" : v?.ok ? "" : "bad");
  }

  function schedule(): void {
    if (!raf) raf = requestAnimationFrame(refresh);
  }

  // ----- events -----
  const onMove = (e: ViewPointer) => {
    cursor = { x: e.point[0], y: e.point[1] };
    if (!active()) return;
    const f = frame.value;
    if (!f) return;
    local = f.toLocal(e.lngLat[0], e.lngLat[1]);
    schedule();
  };

  const onClick = (e: ViewPointer) => {
    const id = active();
    const f = frame.value;
    if (!id || !f || busy || spaceDown) return;
    if (view.metersPerPixel() > BUILD_MAX_MPP) {
      flash(L("Приблизьте карту", "Zoom in on the map"));
      return;
    }
    cursor = { x: e.point[0], y: e.point[1] };
    const [x, y] = f.toLocal(e.lngLat[0], e.lngLat[1]);
    local = [x, y];
    const v = evaluate(id, x, y);
    if (!v) {
      const st = state.value;
      const seg = st?.region ? findRegionalSegment(st.region, f, x, y, MAX_SNAP_M, true) : null;
      if (seg && st) {
        if (!canEditRegionalRoad(st, (seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2)) {
          flash(REGIONAL_TOO_FAR());
          return;
        }
        busy = true;
        sendCmd({ type: "claimRegionalRoad", a: seg.a, b: seg.b })
          .then((r) => {
            if (!r.ok) flash(r.reason ?? L("Не удалось занять дорогу", "Could not claim road"));
            else play("click");
          })
          .catch(() => flash(L("Не удалось занять дорогу", "Could not claim road")))
          .then(() => {
            busy = false;
            refresh();
          });
        return;
      }
      flash(L("Здесь нет места вдоль дороги", "No room along the road here"));
      return;
    }
    // A finger has no hover: the first tap shows the lot and its verdict, a second tap on the same lot places.
    if (e.pointerType === "touch") {
      const key = v.foundationId ?? `${v.edge}:${v.side}:${v.i}`;
      if (tapped !== key) {
        tapped = key;
        cursor = { x: e.point[0], y: e.point[1] };
        refresh();
        return;
      }
    }
    tapped = null;
    if (!v.ok) {
      if (!v.pending) flash(v.text);
      schedule();
      return;
    }
    busy = true;
    const requested = action;
    if (v.foundationId) {
      sendCmd({ type: "placeOnFoundation", template: placeTemplate(id), foundationId: v.foundationId })
        .then((r) => {
          if (!r.ok) flash(r.reason ?? L("Не удалось поставить здание", "Could not place the building"));
          else play("place");
        })
        .catch(() => flash(L("Не удалось поставить здание", "Could not place the building")))
        .then(() => {
          busy = false;
          refresh();
        });
      return;
    }
    const t = BUILDINGS[placeTemplate(id)];
    clearTimeout(timer);
    survey = null;
    const measure = v.radius !== undefined ? siteAt(f, v.center[0], v.center[1], v.radius, state.value?.clearings) : Promise.resolve(NO_SITE);
    measure
      .then((site) => {
        if (requested !== action || f !== frame.value) return;
        const st = state.value;
        const check = st ? canPlace(st, t, v.edge, v.side, v.i, site) : { ok: false as const, reason: L("Нет данных", "No data") };
        if (!check.ok) {
          flash(check.reason);
          return;
        }
        return sendCmd({ type: "placeBuilding", template: placeTemplate(id), edge: v.edge, side: v.side, i: v.i, site }).then((r) => {
          if (!r.ok) flash(r.reason ?? L("Не удалось поставить здание", "Could not place the building"));
          else play("place");
        });
      })
      .catch(() => { if (requested === action) flash(L("Нет данных о местности", "No terrain data")); })
      .then(() => {
        busy = false;
        refresh();
      });
  };

  const onContext = (e: ViewPointer) => {
    if (!active()) return;
    e.original.preventDefault();
    tool.value = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (e.key === " " && active()) {
      e.preventDefault();
      if (!spaceDown) {
        spaceDown = true;
        setSpacePan(true);
        syncPan(view);
      }
      return;
    }
    if (e.key === "Escape" && active()) tool.value = null;
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key !== " " || !spaceDown) return;
    spaceDown = false;
    setSpacePan(false);
    syncPan(view);
  };

  const onBlur = () => {
    if (!spaceDown) return;
    spaceDown = false;
    setSpacePan(false);
    syncPan(view);
  };

  view.on("pointermove", onMove);
  view.on("click", onClick);
  view.on("contextmenu", onContext);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  view.canvas.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "touch" && tapped) return; // a lifted finger: keep the lot its tap showed
    cursor = null;
    local = null;
    clearOverlay();
  });

  // Another tool forgets the lot a tap showed.
  effect(() => {
    const id = active();
    if (id) void placeTemplate(id);
    void frame.value;
    action++;
    tapped = null;
  });

  // Tool switched, or the cells and buildings changed under the cursor: redo the preview.
  effect(() => {
    const selected = active();
    if (selected) void placeTemplate(selected);
    void zones.value;
    void buildingSet.value;
    void state.value?.wildland;
    void state.value?.finds.foundations;
    untracked(() => {
      clearOverlay();
      const id = active();
      if (!id && spaceDown) {
        spaceDown = false;
        setSpacePan(false);
      }
      syncPan(view);
      if (!id) view.canvas.style.cursor = placementCursor(false, "none");
      else if (local) refresh();
      else view.canvas.style.cursor = placementCursor(true, "pending");
    });
  });
}
