import { afterEach, expect, it, vi } from "vitest";
import { GpuTimer } from "./timer";

afterEach(() => vi.unstubAllGlobals());
it("pairs separately submitted overlay/main ranges without charging the idle gap, and never reuses a stale overlay", async () => {
  vi.stubGlobal("GPUBufferUsage", { QUERY_RESOLVE:1, COPY_SRC:2, MAP_READ:4, COPY_DST:8 });
  vi.stubGlobal("GPUMapMode", { READ:1 });
  type Buffer = {data:ArrayBuffer; mapAsync:()=>Promise<void>; getMappedRange:()=>ArrayBuffer; unmap:()=>void};
  const stamps = [0n, 0n, 0n, 0n], complete: (()=>void)[] = [], sizes: number[] = [];
  const timer = new GpuTimer({
    createQuerySet: ({count}: {count:number}) => {expect(count).toBe(4);return {};},
    createBuffer: ({size}: {size:number}) => {const data=new ArrayBuffer(size);
      return {data,mapAsync:()=>new Promise<void>(r=>complete.push(r)),getMappedRange:()=>data,unmap:()=>{}};}
  } as unknown as GPUDevice, true);
  const enc = {resolveQuerySet: (_q:unknown,_at:number,n:number,b:Buffer) => {
    sizes.push(n); new BigUint64Array(b.data).set(stamps.slice(0,n));
  }, copyBufferToBuffer:(a:Buffer,_from:number,b:Buffer,_to:number,n:number)=>new Uint8Array(b.data).set(new Uint8Array(a.data,0,n))} as unknown as GPUCommandEncoder;
  const received:number[]=[];timer.onSample=ms=>received.push(ms);
  expect(timer.extraPassWrites()).toBeUndefined();
  timer.passWrites();
  expect(timer.extraPassWrites()).toMatchObject({beginningOfPassWriteIndex:2,endOfPassWriteIndex:3});
  stamps.splice(0,4,50_000_000n,53_000_000n,11_000_000n,13_000_000n);
  timer.resolveInto(enc);timer.afterSubmit(); // capture slot before callback of following frame
  timer.passWrites();stamps.splice(0,2,70_000_000n,1_270_000_000n);timer.resolveInto(enc);timer.afterSubmit();
  complete[1]();await Promise.resolve();complete[0]();await Promise.resolve();
  expect(sizes).toEqual([4,2]);expect(received).toEqual([1200,5]); // real 1.2s hitch is not silently discarded
});
