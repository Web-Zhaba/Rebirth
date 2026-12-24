import type { View } from "../view/view";
import { computed } from "@preact/signals";
import { useLayoutEffect, useState } from "preact/hooks";
import { articles, buildings, chronicle, city, finds, sendCmd, setSpeed, speed, visibleArticles } from "../simClient";
import { findsView } from "./findsModel";
import { L } from "../i18n";
import { Notebook } from "./Notebook";
import { readSeen, writeSeen } from "./notebookLogic";
import { notebookPlaces } from "./notebookPlaces";
import { openPanel, rightPanel } from "./panels";
import { articleMapMpp } from "./articleMapModel";

// Build the catalogue only while reading. The worker keeps sending snapshots while the HUD is visible.
const places = computed(() => {
  const f = finds.value, b = buildings.value;
  const items = f && b ? findsView({ finds: f, buildings: b, articles: articles.value }) : [];
  return notebookPlaces({ finds: f, buildings: b, items, articles: visibleArticles.value });
});

export function NotebookHost({ view }: { view: View }) {
  const open = rightPanel.value === "notebook";
  const [seen, setSeen] = useState(readSeen);
  const total = visibleArticles.value.length;
  useLayoutEffect(() => {
    if (!open) return;
    const previous = speed.peek();
    setSpeed(0);
    return () => { if (speed.peek() === 0) setSpeed(previous); };
  }, [open]);
  useLayoutEffect(() => {
    if (open && total !== seen) {
      setSeen(total);
      writeSeen(total);
    }
  }, [open, total, seen]);

  return <Notebook open={open} unseen={Math.max(0, total - seen)} city={city.value!}
    places={open ? places.value : []} chronicle={open ? chronicle.value : []}
    onOpenChange={next => openPanel(next ? "notebook" : null)}
    onMap={center => {
      openPanel(null);
      view.flyTo({ center, mpp: articleMapMpp(view.metersPerPixel()) });
    }}
    onItem={async (action, id) => {
      const r = await sendCmd(action === "return" ? { type: "returnFind", id } : { type: "useFind", id });
      return r.ok ? null : r.reason ?? L("Не вышло", "That didn't work");
    }} />;
}
