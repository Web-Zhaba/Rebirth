import { useEffect, useState } from "preact/hooks";
import type { View } from "../view/view";
import { START_MINUTE_OF_DAY } from "../sim/time";
import { gameClock, gameNow, lifeRests, lifeTrips } from "../simClient";
import { followed, followInfo, stopFollowing } from "./follow";
import { enterFirstPersonMode, fpEnabled } from "./firstPersonStore";
import { followStatus, residentPlace } from "./followModel";
import { Icon } from "./Icon";
import { IconButton, Panel } from "./kit";
import {ResourceBag} from "./ResourceInspectors";
import {resourcePort} from "./resourcePort";
import {culturalBuilding} from "./culturalBuilding";
import { ResidentBag } from "./ResidentBag";
import { NeedsBars } from "./NeedsBars";
import { L } from "../i18n";

// Small card in the centre column while the camera follows one resident (src/ui/FollowCamera.tsx).
export function FollowCard({ view }: { view?: View }) {
  const target = followed.value;
  const info = followInfo.value;
  void gameClock.value; // subscribe: the card re-renders as the game clock moves the resident along the walk
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!target || !view?.activeWalk) return;
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, [target?.id, view]);
  if (!target) return null;
  const now = gameNow();
  const minute = (((now + START_MINUTE_OF_DAY) % 1440) + 1440) % 1440;
  const liveWalk = view?.activeWalk ? view.activeWalk(target.id) : undefined;
  const culture=resourcePort.value&&info?.id===target.id&&info.shelter?culturalBuilding(info.shelter):null;
  const status = followStatus(info, residentPlace(lifeTrips.value, lifeRests.value, target.id, minute, liveWalk));
  return (
    <Panel class={`follow-card follow-${status.key}`} role="status" aria-live="polite">
      <div class="follow-head">
        <strong>
          <Icon name="locate" size={16} /> {target.name}
        </strong>
        {import.meta.env.DEV && fpEnabled.value && <IconButton icon="traffic" size={16} label={`${L("От 1-го лица за", "First person as")} ${target.name}`} onClick={() => void enterFirstPersonMode(target.id, view)} />}
        <IconButton icon="close" label={L("Перестать следить", "Stop following")} size={16} onClick={stopFollowing} />
      </div>
      <div class="follow-status">{status.text}</div>
      <div class="people-note">{status.note ?? L("Данных о жителе нет", "No data on this resident")}</div>
      {culture&&<div class="people-note">{L(...culture.form)} · {L(...culture.climate)} · {L(...culture.material)}</div>}
      {resourcePort.value?<ResourceBag key={target.id} id={target.id} port={resourcePort.value}/>:info?.id===target.id && info.inventory && <ResidentBag key={target.id} id={target.id} bag={info.inventory} />}
      {info?.needs && <NeedsBars needs={info.needs} />}
      {info?.problems && info.problems.length > 0 && <div class="prod-warn">{L("Тяжело:", "Struggling:")} {info.problems.join(", ")}</div>}
      {typeof info?.work === "number" && info.work < 0.95 && <div class="people-note">{L("Силы к работе:", "Fitness for work:")} {Math.round(info.work * 100)}{L(" %", "%")}</div>}
    </Panel>
  );
}
