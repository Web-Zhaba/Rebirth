import { describe, expect, it } from "vitest";
import { tileKey } from "../geo/mercator";
import { TileStream, type BakeResponse } from "./demStream";

function setup() {
  const sent: { type: string; z: number; x: number; y: number }[] = [];
  const worker = { postMessage: (message: (typeof sent)[number]) => sent.push(message) };
  const stream = new TileStream<BakeResponse, { key: number }>("test", () => worker as unknown as Worker, (key) => ({ key }));
  return { stream, sent };
}

describe("overview prefill", () => {
  it("streams detail immediately and loads each prepared page only once", async () => {
    const { stream, sent } = setup();
    const root = tileKey(0, 0, 0);
    const missing = tileKey(1, 1, 0);
    const detail = tileKey(2, 2, 0);
    const prefill = stream.prefill(1, Promise.resolve([{ key: root }]));
    stream.beginFrame();
    stream.want(root, -1);
    stream.want(missing, -1);
    stream.want(detail, 2);
    stream.pump();
    expect(sent).toEqual([expect.objectContaining({ type: "load", z: 2, x: 2 })]);

    await prefill;
    stream.beginFrame();
    stream.want(root, -1);
    stream.want(missing, -1);
    stream.want(detail, 2);
    stream.pump();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ type: "load", z: 1, x: 1 });
    expect(stream.take(4)).toEqual([{ key: root }]);
  });

  it("uses the worker for coarse pages if the pack fails", async () => {
    const { stream, sent } = setup();
    await stream.prefill(1, Promise.reject(new Error("Unavailable")));
    stream.beginFrame();
    stream.want(tileKey(0, 0, 0), -1);
    stream.pump();
    expect(sent).toEqual([expect.objectContaining({ type: "load", z: 0, x: 0, y: 0 })]);
  });
});

describe("network transitions", () => {
  it("sends no new jobs offline and resumes visible demand immediately", () => {
    const {stream,sent}=setup();
    const key=tileKey(8,50,45);
    for(let i=0;i<100;i++){stream.beginFrame(false);stream.want(key,0);stream.pump();}
    expect(sent).toHaveLength(0);
    stream.beginFrame(true);stream.want(key,0);stream.pump();
    expect(sent).toHaveLength(1);
  });
});
