import { L } from "../i18n";
import { FIRE_DEPOT_RADIUS, fireDepotRadius } from "../sim/fireDepotRadius";
import type { Building } from "../sim/types";
import { act, Section } from "./InspectorParts";
import { IconButton } from "./kit";

// The visible circle is the outer bound, not a promise of coverage where roads are missing.
export function FireDepotControl({ b }: { b: Building }) {
  const radius = fireDepotRadius(b);
  const { min, max, step } = FIRE_DEPOT_RADIUS;
  const set = (next: number) => act({ type: "setFireDepotRadius", id: b.id, radius: next });
  return (
    <Section title={L("Пожарная охрана", "Fire protection")}>
      <div class="insp-line staff-line">
        <span class="insp-label">{L("Радиус выезда", "Response radius")}</span>
        <span class="staff-ctl" role="group" aria-label={L("Радиус выезда пожарных", "Firefighter response radius")}>
          <IconButton icon="minus" size={14} label={L("Уменьшить радиус", "Decrease radius")} disabled={radius <= min} onClick={() => set(radius - step)} />
          <b aria-live="polite">{radius} {L("м", "m")}</b>
          <IconButton icon="plus" size={14} label={L("Увеличить радиус", "Increase radius")} disabled={radius >= max} onClick={() => set(radius + step)} />
        </span>
      </div>
      <div class="people-note">{L(
        "Кольцо на карте — предельная зона выезда. Пожарные добираются по готовым дорогам; длина маршрута не должна превышать выбранный радиус. Действующие выезды продолжаются.",
        "The map circle marks the outer limit. Firefighters follow completed roads; the route must fit within the chosen radius. Current responses continue.",
      )}</div>
    </Section>
  );
}
