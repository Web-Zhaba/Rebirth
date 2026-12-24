import { useEffect, useRef, useState } from "preact/hooks";
import { L, plural } from "../i18n";
import { prefersReducedMotion } from "../map/motion";
import { NEED_NAMES, NEEDS } from "../sim/needs";
import { wildlifeFocus } from "../sim/wildlifeFight";
import { ANIMALS } from "../world/wildlifeCatalog";
import type { DialogueTopic, FpNeedAction, FpWorkTarget, Needs } from "../sim/types";
import { speed as simSpeed, fpView, queryDialogue, sendCmd, setSpeed, state } from "../simClient";
import type { FirstPersonPose, View } from "../view/view";
import { Clock } from "./Clock";
import {
  compassCardinal,
  compassMarkers,
  compassTicks,
  findInteractContext,
  focusedCompassMarker,
  fpFavorEntries,
  fpNeedAlerts,
  randomWorkZone,
  workStrikeScore,
  type InteractAction,
} from "./firstPersonModel";
import {
  enterFirstPersonMode,
  exitFirstPersonMode,
  fpDialogue,
  fpFeed,
  fpWork,
  pushFpFeed,
} from "./firstPersonStore";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import { Button, IconButton, Panel } from "./kit";
import { play } from "./sound";
import "./firstPerson.css";

const MOVE_SYNC_MS = 1200;

const RELATION_LABEL: Record<string, string> = {
  family: L("Семья", "Family"),
  friend: L("Друг", "Friend"),
  neighbor: L("Сосед", "Neighbor"),
  stranger: L("Знакомство", "Stranger"),
};

const NEED_ICON: Record<keyof Needs, IconName> = {
  food: "food",
  rest: "chair",
  social: "mood",
  warmth: "log",
};

function isTypingOrModal(el: EventTarget | null): boolean {
  const h = el as HTMLElement | null;
  if (h && (["INPUT", "TEXTAREA", "SELECT"].includes(h.tagName) || h.isContentEditable)) return true;
  return !!document.querySelector("dialog[open]");
}

function WorkMinigame({
  onFinish,
  onCancel,
}: {
  onFinish: (target: FpWorkTarget, quality: number) => void;
  onCancel: () => void;
}) {
  const session = fpWork.value;
  const [cursor, setCursor] = useState(0.5);
  const cursorRef = useRef(0.5);
  const [zone, setZone] = useState(() => randomWorkZone());
  const zoneRef = useRef(zone);

  useEffect(() => {
    if (!session) return;
    const next = randomWorkZone();
    zoneRef.current = next;
    setZone(next);
  }, [session?.target, session?.done]);

  useEffect(() => {
    if (!session) return;
    let raf = 0;
    const start = performance.now();
    const phase0 = Math.random() * Math.PI * 2;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const t = ((now - start) / 1000) * 1.45;
      const v = 0.5 + 0.48 * Math.sin(t * Math.PI + phase0);
      cursorRef.current = v;
      setCursor(v);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [session?.target]);

  const strike = () => {
    const s = fpWork.peek();
    if (!s) return;
    const { hit, quality } = workStrikeScore(cursorRef.current, zoneRef.current.lo, zoneRef.current.hi);
    play(hit ? "click" : "page");
    const qualities = [...s.qualities, quality];
    const done = s.done + 1;
    if (done >= s.strokes) {
      const avg = qualities.reduce((a, b) => a + b, 0) / qualities.length;
      fpWork.value = null;
      onFinish(s.target, avg);
    } else {
      fpWork.value = { ...s, done, qualities };
    }
  };

  useEffect(() => {
    if (!session) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTypingOrModal(e.target)) return;
      if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        e.stopImmediatePropagation();
        strike();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [!!session]);

  if (!session) return null;
  return (
    <Panel class="fp-work-card" role="dialog" aria-label={session.label}>
      <div class="fp-card-head">
        <strong>
          <Icon name="build" size={16} /> {session.label}
        </strong>
        <span class="fp-chip">
          {session.done}/{session.strokes}
        </span>
      </div>
      <div class="fp-work-hint">
        {L("Попадите в янтарную метку для лучшей выработки (Пробел или клик)", "Hit the amber mark for higher output (Space or click)")}
      </div>
      <div class="fp-meter" aria-hidden="true">
        <div class="fp-meter-zone" style={{ left: `${zone.lo * 100}%`, width: `${(zone.hi - zone.lo) * 100}%` }} />
        <div class="fp-meter-needle" style={{ left: `${cursor * 100}%` }} />
      </div>
      <div class="fp-work-actions">
        <Button variant="primary" onClick={strike}>
          {L("Приложить усилие [Пробел]", "Strike [Space]")}
        </Button>
        <Button onClick={onCancel}>{L("Отмена [Esc]", "Cancel [Esc]")}</Button>
      </div>
    </Panel>
  );
}

function DialogueCard({
  onSelectTopic,
  onAcceptFavor,
  onClose,
}: {
  onSelectTopic: (topic: DialogueTopic) => void;
  onAcceptFavor: () => void;
  onClose: () => void;
}) {
  const dlg = fpDialogue.value;
  if (!dlg) return null;
  const info = dlg.info;
  const favorTopic = info.topics.find((t) => t.id === "favor" && t.favorOffer);
  const showOffer = Boolean(favorTopic?.favorOffer && dlg.line === favorTopic.response);
  return (
    <Panel class="fp-dialogue-card" role="dialog" aria-label={info.name}>
      <div class="fp-card-head">
        <div>
          <strong>{info.name}</strong>
          <div class="fp-dlg-sub">
            {info.age} {plural(info.age, "год", "года", "лет", "year")} · {info.role}
          </div>
        </div>
        <IconButton icon="close" size={16} label={L("Закончить разговор", "End conversation")} onClick={onClose} />
      </div>
      <div class="fp-dlg-meta">
        <span class="fp-chip">{RELATION_LABEL[info.relation]} · {info.familiarity}</span>
        {info.family && <span class="fp-chip">{info.family}</span>}
        <span class="fp-chip">{L("Настроение", "Mood")}: {info.mood}</span>
        {info.alreadyTalkedToday && <span class="fp-chip">{L("Сегодня уже беседовали", "Chatted today")}</span>}
      </div>
      <p class="fp-dlg-speech">{dlg.line}</p>
      {dlg.note && <div class={`fp-dlg-note is-${dlg.noteTone ?? "ok"}`}>{dlg.note}</div>}
      {showOffer && favorTopic?.favorOffer && (
        <div class="fp-favor-box">
          <div class="fp-favor-details">
            <div><b>{L("Что сделать", "Task")}:</b> {favorTopic.favorOffer.what}</div>
            <div><b>{L("Где", "Where")}:</b> {favorTopic.favorOffer.where}</div>
            <div><b>{L("Сдать", "Turn in")}:</b> {favorTopic.favorOffer.fromName}</div>
          </div>
          <Button variant="primary" onClick={onAcceptFavor}>
            {L("Взяться за поручение [Enter]", "Accept errand [Enter]")}
          </Button>
        </div>
      )}
      <div class="fp-dlg-topics">
        {info.topics.map((t, i) => (
          <button
            key={t.id}
            type="button"
            class={`fp-topic-btn${t.id === "turnin" ? " is-turnin" : ""}${t.disabledReason ? " is-disabled" : ""}`}
            onClick={() => onSelectTopic(t)}
            title={t.disabledReason}
          >
            <span class="fp-key">{i + 1}</span>
            <span>{t.label}</span>
            {t.disabledReason && <span class="fp-topic-tag">{t.disabledReason}</span>}
          </button>
        ))}
        <button type="button" class="fp-topic-btn fp-topic-bye" onClick={onClose}>
          <span class="fp-key">Esc</span>
          <span>{L("Проститься", "Farewell")}</span>
        </button>
      </div>
    </Panel>
  );
}

export function FirstPersonOverlay({ view }: { view: View }) {
  const fp = fpView.value;
  const sim = state.value;
  const active = fp?.active === true;
  const [pose, setPose] = useState<FirstPersonPose | null>(null);
  const lastSyncRef = useRef<{ x: number; y: number; at: number }>({ x: 0, y: 0, at: 0 });
  const collapseSeenRef = useRef<string | undefined>(undefined);
  const actionBusyRef = useRef(false);
  const doorBusyRef = useRef(false);
  const [doorFade, setDoorFade] = useState(false);

  // Sync FP mode entry/exit with View.firstPerson and document body class.
  useEffect(() => {
    document.documentElement.classList.toggle("fp-mode", active);
    const api = view.firstPerson;
    if (!api) return;
    if (active && fp) {
      if (!api.active()) {
        api.enter({
          x: fp.x,
          y: fp.y,
          heading: fp.heading,
          hideResidentId: fp.residentId,
          avatar: { residentId: fp.residentId, age: fp.age, sex: fp.sex },
        });
        const current = api.pose();
        lastSyncRef.current = { x: current?.x ?? fp.x, y: current?.y ?? fp.y, at: performance.now() };
        // The worker round-trip may take a few frames while this resident is walking.
        if (current && (Math.hypot(current.x - fp.x, current.y - fp.y) > 0.02 || current.heading !== fp.heading)) {
          void sendCmd({ type: "fpMove", x: current.x, y: current.y, heading: current.heading, dist: 0, sprint: false });
        }
      }
    } else if (api.active()) {
      api.exit();
    }
  }, [view, active, fp?.residentId]);

  useEffect(() => {
    return () => {
      document.documentElement.classList.remove("fp-mode");
      view.firstPerson?.exit();
    };
  }, [view]);

  // Keep simulation speed locked at 1x while in first-person mode.
  useEffect(() => {
    if (active && simSpeed.value !== 1) setSpeed(1);
  }, [active, simSpeed.value]);

  // A validated worker transition moves the existing avatar; it never exits first-person mode.
  useEffect(() => {
    if (!fp?.active) return;
    const api = view.firstPerson;
    if (!api || api.pose()?.interiorId === fp.interiorId) return;
    if (fp.interiorId !== undefined && !api.prepareInterior()) return;
    api.setInterior(fp.interiorId, fp.x, fp.y, fp.heading);
    lastSyncRef.current = { x: fp.x, y: fp.y, at: performance.now() };
  }, [view, fp?.active, fp?.interiorId]);

  // Collapse teleport + warning feed.
  useEffect(() => {
    if (!fp?.active) return;
    if (fp.lastCollapse && fp.lastCollapse !== collapseSeenRef.current) {
      collapseSeenRef.current = fp.lastCollapse;
      view.firstPerson?.teleport(fp.x, fp.y, fp.heading);
      lastSyncRef.current = { x: fp.x, y: fp.y, at: performance.now() };
      pushFpFeed(fp.lastCollapse, "warn");
      play("error");
    }
  }, [view, fp?.active, fp?.lastCollapse, fp?.x, fp?.y]);

  // Keep movement stamina factor synced.
  useEffect(() => {
    if (!fp?.active) return;
    view.firstPerson?.setMoveFactor(fp.moveFactor, fp.needs.rest >= 15 && fp.needs.food >= 15);
  }, [view, fp?.active, fp?.moveFactor, fp?.needs.rest, fp?.needs.food]);

  // Subscribe to camera pose and sync position periodically to the sim worker.
  useEffect(() => {
    const api = view.firstPerson;
    if (!api) return;
    return api.onPose((next) => {
      setPose(next);
      if (!next) return;
      const now = performance.now();
      const moved = Math.hypot(next.x - lastSyncRef.current.x, next.y - lastSyncRef.current.y);
      if (moved >= 1 && now - lastSyncRef.current.at >= MOVE_SYNC_MS) {
        lastSyncRef.current = { x: next.x, y: next.y, at: now };
        void sendCmd({
          type: "fpMove",
          x: next.x,
          y: next.y,
          heading: next.heading,
          dist: moved,
          sprint: next.sprinting,
        });
      }
    });
  }, [view]);

  const flushMoveNow = async (syncAim = false): Promise<void> => {
    const cur = view.firstPerson?.pose();
    if (!cur) return;
    const dist = Math.hypot(cur.x - lastSyncRef.current.x, cur.y - lastSyncRef.current.y);
    if (dist > 0.05 || syncAim) {
      lastSyncRef.current = { x: cur.x, y: cur.y, at: performance.now() };
      await sendCmd({
        type: "fpMove",
        x: cur.x,
        y: cur.y,
        heading: cur.heading,
        dist,
        sprint: cur.sprinting,
      });
    }
  };

  // Pause walk/look controls & release pointer lock while dialogue or minigame is open.
  const modalBusy = fpDialogue.value !== null || fpWork.value !== null;
  useEffect(() => {
    const api = view.firstPerson;
    if (!api || !active) return;
    api.setControlsPaused(modalBusy || doorFade);
    if (modalBusy) api.exitPointerLock();
  }, [view, active, modalBusy, doorFade]);

  // Animate player arms while working in minigame.
  const isWorking = fpWork.value !== null;
  useEffect(() => {
    if (!active) return;
    view.firstPerson?.setWorking(isWorking);
  }, [view, active, isWorking]);

  // Turn the villager toward the player during dialogue.
  const talkingId = fpDialogue.value?.info.id ?? null;
  useEffect(() => {
    view.firstPerson?.setTalkingTo(talkingId);
  }, [view, talkingId]);

  const refreshBrushwood = (target: Extract<FpWorkTarget, { kind: "brushwood" }>) => {
    const tree = view.firstPerson?.pose()?.brushwood;
    if (tree && tree.x === target.x && tree.y === target.y) return { ...target, hitX: tree.hitX, hitY: tree.hitY };
    pushFpFeed(L("Дерево больше не в прицеле", "The tree is no longer in your sights"), "warn");
  };

  const finishWork = async (target: FpWorkTarget, quality: number) => {
    if (target.kind === "forage" && view.firstPerson?.pose()?.wildFood?.id !== target.patchId) {
      pushFpFeed(L("Растение больше не в прицеле", "The plant is no longer in your sights"), "warn");
      return;
    }
    await flushMoveNow(target.kind === "forage" || target.kind === "brushwood");
    if (target.kind === "brushwood") {
      const current = refreshBrushwood(target);
      if (!current) return;
      target = current;
    }
    const r = await sendCmd({ type: "fpWork", target, quality });
    if (r.ok) {
      play("finished");
      if (r.detail) pushFpFeed(r.detail, "ok");
    } else if (r.reason) {
      play("error");
      pushFpFeed(r.reason, "warn");
    }
  };

  const runNeed = async (action: FpNeedAction) => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      await flushMoveNow(true);
      const r = await sendCmd({ type: "fpNeed", action });
      if (r.ok) {
        play("place");
        if (r.detail) pushFpFeed(r.detail, "ok");
      } else if (r.reason) {
        play("error");
        pushFpFeed(r.reason, "warn");
      }
    } finally {
      actionBusyRef.current = false;
    }
  };

  const runDoor = async (buildingId: number) => {
    const api = view.firstPerson;
    if (!api || actionBusyRef.current || doorBusyRef.current) return;
    if (!api.prepareInterior()) {
      pushFpFeed(L("Не удалось открыть 3D-интерьер в этом браузере.", "Could not render the interior in this browser."), "warn");
      return;
    }
    actionBusyRef.current = doorBusyRef.current = true;
    api.setControlsPaused(true);
    setDoorFade(true);
    try {
      await flushMoveNow(true);
      if (!prefersReducedMotion()) await new Promise(resolve => window.setTimeout(resolve, 175));
      const result = await sendCmd({ type: "fpDoor", id: buildingId });
      const next = fpView.peek();
      if (result.ok && next?.active) {
        api.setInterior(next.interiorId, next.x, next.y, next.heading);
        lastSyncRef.current = { x: next.x, y: next.y, at: performance.now() };
        play("page");
      } else if (result.reason) {
        play("error");
        pushFpFeed(result.reason, "warn");
      }
    } finally {
      setDoorFade(false);
      api.setControlsPaused(false);
      actionBusyRef.current = doorBusyRef.current = false;
    }
  };

  const openTalk = async (residentId: number) => {
    const q = await queryDialogue(residentId);
    if (!q) {
      pushFpFeed(L("Житель ушёл слишком далеко", "Villager is out of reach"), "warn");
      return;
    }
    play("page");
    fpDialogue.value = { info: q, line: q.greeting };
  };

  const triggerAction = (a: InteractAction) => {
    if (a.disabledReason) {
      play("error");
      pushFpFeed(a.disabledReason, "warn");
      return;
    }
    if (doorBusyRef.current) return;
    if (a.kind === "door" && a.buildingId !== undefined) {
      void runDoor(a.buildingId);
    } else if (a.kind === "talk" && a.residentId !== undefined) {
      void openTalk(a.residentId);
    } else if (a.kind === "work" && a.workTarget) {
      const target = a.workTarget.kind === "brushwood" ? refreshBrushwood(a.workTarget) : a.workTarget;
      if (!target) return;
      fpWork.value = {
        target,
        label: a.workLabel ?? a.label,
        strokes: a.workStrokes ?? 3,
        done: 0,
        qualities: [],
      };
    } else if (a.kind === "need" && a.needAction) {
      void runNeed(a.needAction);
    }
  };

  const selectTopic = async (topic: DialogueTopic) => {
    const cur = fpDialogue.peek();
    if (!cur) return;
    if (topic.disabledReason) {
      play("error");
      fpDialogue.value = { ...cur, note: topic.disabledReason, noteTone: "warn" };
      return;
    }
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      play("click");
      const r = await sendCmd({ type: "fpTalk", targetId: cur.info.id, topic: topic.id });
      if (topic.id === "turnin" && r.ok && r.detail) {
        play("finished");
        pushFpFeed(r.detail, "ok");
      } else if (!r.ok) {
        play("error");
      }
      const nextInfo = await queryDialogue(cur.info.id);
      const nextTone: "ok" | "warn" | "muted" = !r.ok
        ? "warn"
        : !cur.info.alreadyTalkedToday || topic.id === "turnin" || topic.id === "cheer"
          ? "ok"
          : "muted";
      const nextLine = r.ok ? topic.response : cur.line;
      if (nextInfo) {
        fpDialogue.value = {
          info: nextInfo,
          line: nextLine,
          note: r.ok ? r.detail : r.reason,
          noteTone: nextTone,
        };
      } else {
        fpDialogue.value = {
          ...cur,
          line: nextLine,
          note: r.ok ? r.detail : r.reason,
          noteTone: nextTone,
        };
      }
    } finally {
      actionBusyRef.current = false;
    }
  };

  const acceptFavor = async () => {
    const cur = fpDialogue.peek();
    if (!cur || actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      const r = await sendCmd({ type: "fpTalk", targetId: cur.info.id, topic: "favor", acceptFavor: true });
      if (r.ok) {
        play("pin");
        if (r.detail) pushFpFeed(r.detail, "ok");
      } else {
        play("error");
      }
      const nextInfo = await queryDialogue(cur.info.id);
      if (nextInfo) {
        fpDialogue.value = {
          info: nextInfo,
          line: r.ok ? L("Спасибо! Буду ждать вестей.", "Thank you! I will wait for good news.") : cur.line,
          note: r.ok ? r.detail : r.reason,
          noteTone: r.ok ? "ok" : "warn",
        };
      }
    } finally {
      actionBusyRef.current = false;
    }
  };

  const takeWildlifeAction = async () => {
    if (actionBusyRef.current || fpDialogue.peek() || fpWork.peek()) return;
    const at = view.firstPerson?.pose();
    const world = state.peek();
    const target = at && at.interiorId === undefined && world ? wildlifeFocus(world, at) : undefined;
    if (!target) return;
    actionBusyRef.current = true;
    try {
      await flushMoveNow(true);
      const r = await sendCmd({ type: "fpWildlife", animalId: target.id, action: target.action });
      if (r.ok) {
        play(target.action === "attack" ? "click" : "finished");
        if (r.detail) pushFpFeed(r.detail, "ok");
        if (target.action === "attack") {
          view.firstPerson?.setWorking(true);
          window.setTimeout(() => view.firstPerson?.setWorking(!!fpWork.peek()), 300);
        }
      } else if (r.reason) {
        play("error");
        pushFpFeed(r.reason, "warn");
      }
    } finally { actionBusyRef.current = false; }
  };

  const indoors = pose?.interiorId !== undefined;
  const combatFocus = active && !indoors && pose && sim ? wildlifeFocus(sim, pose) : undefined;
  const nearby = active && pose ? view.firstPerson?.nearbyWalkers(7.5) ?? [] : [];
  const ctx = active && pose && sim ? findInteractContext(view.firstPerson?.pose() ?? pose, sim, nearby, fp) : null;

  // Global keyboard handler: V toggles FP mode; E/R/T/G/F trigger context actions; 1-6 pick dialogue topics; Esc steps out cleanly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || doorBusyRef.current || isTypingOrModal(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === "KeyV") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (fpView.peek()?.active) void exitFirstPersonMode(view);
        else void enterFirstPersonMode(undefined, view);
        return;
      }

      if (!fpView.peek()?.active) return;

      const dlg = fpDialogue.peek();
      if (dlg) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < dlg.info.topics.length) {
          e.preventDefault();
          e.stopImmediatePropagation();
          void selectTopic(dlg.info.topics[idx]);
          return;
        }
        if (e.code === "Enter") {
          const favorTopic = dlg.info.topics.find((t) => t.id === "favor" && t.favorOffer);
          if (favorTopic && dlg.line === favorTopic.response) {
            e.preventDefault();
            e.stopImmediatePropagation();
            void acceptFavor();
            return;
          }
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          fpDialogue.value = null;
          return;
        }
        return;
      }

      if (fpWork.peek()) return; // WorkMinigame owns Space / Esc

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (document.pointerLockElement === view.canvas) {
          view.firstPerson?.exitPointerLock();
        } else {
          void exitFirstPersonMode(view);
        }
        return;
      }

      const keyUpper =
        e.code === "KeyE"
          ? "E"
          : e.code === "KeyR"
            ? "R"
            : e.code === "KeyT"
              ? "T"
              : e.code === "KeyG"
                ? "G"
                : e.code === "KeyF"
                  ? "F"
                  : null;
      if (keyUpper === "E") {
        const at = view.firstPerson?.pose();
        const world = state.peek();
        if (at && at.interiorId === undefined && world && wildlifeFocus(world, at)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          void takeWildlifeAction();
          return;
        }
      }
      if (keyUpper) {
        const at = view.firstPerson?.pose();
        const world = state.peek();
        const current = at && world ? findInteractContext(at, world, view.firstPerson?.nearbyWalkers(7.5) ?? [], fpView.peek()) : null;
        const act = current?.actions.find((a) => a.key === keyUpper);
        if (act) {
          e.preventDefault();
          e.stopImmediatePropagation();
          triggerAction(act);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [view, ctx]);

  if (!active || !fp || !sim || !pose) return null;

  const getWalkerPos = (id: number) => view.firstPerson?.walkerPosition(id) ?? null;
  const ticks = compassTicks(pose.heading);
  const markers = indoors ? [] : compassMarkers(pose, sim, fp, getWalkerPos);
  const focused = focusedCompassMarker(markers);
  const favorEntries = fpFavorEntries(pose, sim, fp, getWalkerPos);
  const alerts = fpNeedAlerts(fp.needs, sim.weather.now.temp, sim.stock, indoors);
  const hp = Math.ceil(sim.hp ?? 100);
  const threatened = !indoors && Object.values(sim.combatAnimals ?? {}).some(a => a.target === fp.residentId && (a.phase === "attack" || a.phase === "charge"));
  const critical = fp.needs.food < 20 || fp.needs.warmth < 25 || hp < 28;

  return (
    <div class={`fp-hud${critical ? " is-critical" : ""}`} role="region" aria-label={L("Режим от первого лица", "First-person mode")}>
      <div class={`fp-door-fade${doorFade ? " is-dark" : ""}`} aria-hidden="true" />
      {/* Top-left: compact character, time, temperature, exit */}
      <div class="fp-corner-left">
        <div class="fp-identity-pill">
          <div class="fp-who-line">
            <Icon name="person" size={14} />
            <b>{fp.name}</b>
            <span class="fp-who-role">{fp.role}</span>
          </div>
          <div class="fp-meta-line">
            <Clock />
            <span class="fp-temp">{Math.round(sim.weather.now.temp)} °C</span>
            <button type="button" class="fp-exit-btn" disabled={doorFade} onClick={() => void exitFirstPersonMode(view)}>
              {L("На карту [Esc]", "Map [Esc]")}
            </button>
          </div>
        </div>

        {fpFeed.value.length > 0 && (
          <div class="fp-feed" aria-live="polite">
            {fpFeed.value.map((f) => (
              <div key={f.id} class={`fp-feed-item is-${f.tone}`}>
                {f.text}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top-center: Skyrim-style horizontal compass */}
      <div class="fp-skyrim-compass" aria-label={L("Компас и ориентиры", "Compass and landmarks")}>
        <div class="fp-compass-rail">
          <svg class="fp-compass-needle" viewBox="0 0 12 8" width="12" height="8" aria-hidden="true">
            <polygon points="6,8 0,0 12,0" />
          </svg>
          {ticks.map((t) => (
            <span
              key={t.deg}
              class={`fp-tick${t.major ? " is-major" : ""}${t.label ? " has-label" : ""}`}
              style={{ left: `${t.pct}%`, opacity: t.opacity }}
              aria-hidden="true"
            >
              <i class="fp-tick-mark" />
              {t.label && <span class="fp-tick-label">{t.label}</span>}
            </span>
          ))}
          {markers.map((m) => (
            <span
              key={m.id}
              class={`fp-marker is-${m.kind}${m.clamped ? " is-clamped" : ""}`}
              style={{ left: `${m.pct}%`, opacity: m.opacity }}
              title={`${m.label} · ${m.dist} ${L("м", "m")}`}
            >
              <Icon name={m.icon} size={13} />
            </span>
          ))}
        </div>
        <div class="fp-compass-focus">
          {focused ? (
            <>
              <span class={`fp-focus-name is-${focused.kind}`}>{focused.label}</span>
              <span class="fp-focus-dist">{focused.dist} {L("м", "m")}</span>
            </>
          ) : (
            <span class="fp-focus-heading">
              {compassCardinal(pose.heading)} · {Math.round(pose.heading)}°
            </span>
          )}
        </div>
      </div>

      {/* Top-right: Errands / quests list */}
      {!indoors && <aside class="fp-quests" aria-label={L("Поручения", "Errands")}>
        <div class="fp-quests-head">
          <Icon name="flag" size={13} />
          <span>{L("Поручения", "Errands")}</span>
          {favorEntries.length > 0 && <span class="fp-quests-count">{favorEntries.length}</span>}
        </div>
        {favorEntries.length === 0 ? (
          <div class="fp-quests-empty">
            {L("Нет поручений — поговорите с жителем [E]", "No errands — talk to a villager [E]")}
          </div>
        ) : (
          <ul class="fp-quest-list">
            {favorEntries.map((q) => (
              <li key={q.id} class={`fp-quest-item is-${q.status}`}>
                <div class="fp-quest-row-top">
                  <span class="fp-quest-what">
                    <Icon name={q.status === "ready" ? "check" : "flag"} size={13} />
                    <b>{q.what}</b>
                  </span>
                  <span class={`fp-quest-badge is-${q.status}`}>
                    {q.status === "ready"
                      ? L("Готово", "Ready")
                      : `${q.progress}/${q.goal}`}
                  </span>
                </div>
                <div class="fp-quest-detail">
                  <span>{L("Где", "Where")}:</span> {q.where}
                  {q.whereDist !== null && <span class="fp-quest-dist"> · {q.whereDist} {L("м", "m")}</span>}
                </div>
                <div class={`fp-quest-detail${q.status === "ready" ? " is-turnin-ready" : ""}`}>
                  <span>{L("Сдать", "Turn in")}:</span> {q.fromName} · {q.turnInPlace}
                  <span class="fp-quest-dist"> · {q.turnInDist} {L("м", "m")}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>}

      {/* Center reticle */}
      {!modalBusy && (
        <div class={`fp-reticle${(ctx && !ctx.isWilds) || combatFocus ? " is-active" : ""}`} aria-hidden="true">
          <i class="fp-ret-dot" />
        </div>
      )}

      {/* Bottom-center contextual prompt */}
      {!modalBusy && combatFocus && (
        <div class="fp-prompt" role="status">
          <div class="fp-prompt-head">
            <strong>{L(ANIMALS[combatFocus.kind].name[0], ANIMALS[combatFocus.kind].name[1])}</strong>
            <span>{combatFocus.action === "attack" ? L(`Здоровье: ${Math.ceil(combatFocus.hp ?? 0)}`, `Health: ${Math.ceil(combatFocus.hp ?? 0)}`)
              : L(`Дичь: ${combatFocus.kg} кг`, `Game: ${combatFocus.kg} kg`)}</span>
          </div>
          <div class="fp-prompt-actions">
            <button type="button" class="fp-act-btn" onClick={() => void takeWildlifeAction()}>
              <span class="fp-key">E</span><span>{combatFocus.action === "attack" ? L("Ударить", "Strike") : L("Забрать добычу", "Collect game")}</span>
            </button>
          </div>
        </div>
      )}
      {!modalBusy && !combatFocus && ctx && (
        <div class="fp-prompt" role="status">
          <div class="fp-prompt-head">
            <strong>{ctx.title}</strong>
            {ctx.subtitle && <span>{ctx.subtitle}</span>}
          </div>
          <div class="fp-prompt-actions">
            {ctx.actions.map((a) => (
              <button
                key={`${a.key}-${a.label}`}
                type="button"
                class={`fp-act-btn${a.disabledReason ? " is-disabled" : ""}`}
                onClick={() => triggerAction(a)}
                title={a.disabledReason}
              >
                <span class="fp-key">{a.key}</span>
                <Icon name={a.icon} size={14} />
                <span>{a.label}</span>
                {a.disabledTag && <span class="fp-act-tag">{a.disabledTag}</span>}
              </button>
            ))}
          </div>
          {!pose.pointerLocked && (
            <div class="fp-controls-hint">
              {indoors
                ? L("Клик по экрану — обзор мышью · WASD — идти · E — взаимодействовать", "Click scene — mouse look · WASD — move · E — interact")
                : L("Клик по экрану — обзор мышью · WASD — идти · Shift — бег", "Click scene — mouse look · WASD — move · Shift — sprint")}
            </div>
          )}
        </div>
      )}

      <WorkMinigame onFinish={finishWork} onCancel={() => (fpWork.value = null)} />
      <DialogueCard onSelectTopic={selectTopic} onAcceptFavor={acceptFavor} onClose={() => (fpDialogue.value = null)} />

      {/* Bottom-left: slim classic RPG vitals gauges */}
      <div class="fp-vitals" role="group" aria-label={L("Самочувствие", "Condition")}>
        <div class={`fp-vital-row is-${threatened || hp < 35 ? "bad" : hp < 70 ? "warn" : "ok"}`}>
          <span class="fp-vital-label">{threatened ? L("Зверь атакует", "Animal attacking") : L("Здоровье", "Health")}</span>
          <span class="fp-vital-track" aria-hidden="true"><i class="fp-vital-fill" style={{ width: `${hp}%` }} /></span>
          <span class="fp-vital-val">{hp}</span>
        </div>
        {(Object.keys(NEED_NAMES) as (keyof Needs)[]).map((id) => {
          const val = Math.round(fp.needs[id]);
          const tone = fp.needs[id] < NEEDS.warn[id] ? "bad" : fp.needs[id] < 60 ? "warn" : "ok";
          return (
            <div key={id} class={`fp-vital-row is-${tone}`}>
              <span class="fp-vital-label">
                <Icon name={NEED_ICON[id]} size={12} />
                <span>{NEED_NAMES[id]}</span>
              </span>
              <span class="fp-vital-track" aria-hidden="true">
                <i class="fp-vital-fill" style={{ width: `${val}%` }} />
              </span>
              <span class="fp-vital-val">{val}</span>
              {id === "warmth" && fp.nearHearth && (
                <span class="fp-hearth-tag">{L("Тепло", "Warm")}</span>
              )}
            </div>
          );
        })}
        {alerts.map((a) => (
          <div key={a} class="fp-alert">
            <Icon name="warning" size={12} />
            <span>{a}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
