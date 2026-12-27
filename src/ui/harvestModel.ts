import type { WorkRead } from "../sim/resourceRead";

type Choice = WorkRead["choices"][number];

/** Match all three orders at the same level of mechanisation. Other recipes stay available. */
export function harvestChoices(work: WorkRead): Choice[] {
  const mode = work.choices.some(c => c.mode === work.currentMode && c.outputs.some(o => o.itemId === "raw.fibre"))
    ? work.currentMode : "hand";
  const choices = work.choices.filter(c => c.mode === mode);
  const mixed = choices.find(c => c.outputs.length === 2 && c.outputs.some(o => o.itemId === "raw.fibre"));
  if (!mixed) return [];
  const single = (item: string) => choices.find(c => c.outputs.length === 1 && c.outputs[0].itemId === item);
  const food = single(mixed.outputs[0].itemId), fibre = single("raw.fibre");
  return food && fibre ? [food, mixed, fibre] : [];
}
