import { describe, expect, it } from "vitest";
import { Handler, type Storage } from "./handler";
import type { Cmd, FromWorker } from "./protocol";
import type { SaveV4 } from "./types";

const now = 1_800_000_000_000;

function session(initial?: SaveV4) {
  let save = initial;
  let id = 0;
  const messages: FromWorker[] = [];
  const storage: Storage = {
    get: async () => save,
    put: async (value) => { save = value; },
    clear: async () => { save = undefined; },
  };
  const handler = new Handler(storage, (msg) => messages.push(msg));
  const command = async (cmd: Cmd) => {
    const commandId = ++id;
    await handler.handle({ t: "cmd", id: commandId, cmd });
    return messages.find((msg) => msg.t === "cmdResult" && msg.id === commandId);
  };
  return { handler, command, messages, save: () => save! };
}

const toggle = (on: boolean): Cmd => ({ type: "admin", op: { k: "firstPerson", on } });
const enter: Cmd = { type: "fpEnter" };

describe("first-person session gate", () => {
  it("persists avatar movement and needs without re-posting the town's daily routes", async () => {
    const town = session();
    await town.handler.handle({ t: "found", now, city: { name: "Test", lat: 59.12, lng: 37.9, foundedAt: now }, elevation: 0 });
    await town.command(toggle(true));
    await town.command(enter);
    const id = town.save().sim.fp!.residentId;
    const food = town.save().sim.residents[id].needs!.food;
    town.messages.length = 0;
    for (const x of [2, 4, 6]) {
      expect(await town.command({ type: "fpMove", x, y: 1, heading: 90, dist: 2, sprint: false })).toMatchObject({ ok: true });
    }
    expect(town.messages.filter((m) => m.t === "life")).toHaveLength(0);
    expect(town.messages.filter((m) => m.t === "snapshot").at(-1)).toMatchObject({ sim: { fpView: { x: 6 } } });
    expect(town.save().sim.fp?.x).toBe(6);
    expect(town.save().sim.residents[id].needs!.food).toBeLessThan(food);
  });
  it("blocks direct entry by default, then enables and disables it through the dev admin command", async () => {
    const town = session();
    await town.handler.handle({ t: "found", now, city: { name: "Test", lat: 59.12, lng: 37.9, foundedAt: now }, elevation: 0 });
    expect(await town.command(enter)).toMatchObject({ ok: false });
    expect(town.save().sim.fp).toBeUndefined();
    const before = town.save();
    expect(await town.command(toggle(true))).toMatchObject({ ok: true });
    expect(town.save()).toBe(before);
    expect(await town.command(enter)).toMatchObject({ ok: true });
    expect(town.save().sim.fp?.active).toBe(true);
    expect(await town.command(toggle(false))).toMatchObject({ ok: false });
    expect(await town.command({ type: "fpExit" })).toMatchObject({ ok: true });
    expect(await town.command(toggle(false))).toMatchObject({ ok: true });
    expect(await town.command(enter)).toMatchObject({ ok: false });
    expect(town.save().sim.fp?.active).toBe(false);
  });

  it("loads an active first-person save on the map without granting access or losing its avatar", async () => {
    const town = session();
    await town.handler.handle({ t: "found", now, city: { name: "Test", lat: 59.12, lng: 37.9, foundedAt: now }, elevation: 0 });
    await town.command(toggle(true));
    await town.command(enter);
    const avatar = town.save().sim.fp;
    expect(avatar?.active).toBe(true);

    const reopened = session(town.save());
    await reopened.handler.handle({ t: "load", now, legacy: null });
    expect(reopened.messages.find((msg) => msg.t === "loaded")).toMatchObject({ save: { sim: { fpView: { active: false, residentId: avatar?.residentId } } } });
    expect(await reopened.command(enter)).toMatchObject({ ok: false });
    await reopened.handler.handle({ t: "flush" });
    expect(reopened.save().sim.fp).toMatchObject({ active: false, residentId: avatar?.residentId });
  });
});
