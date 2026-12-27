import { afterEach, expect, it, vi } from "vitest";
import { defaultCamera } from "../camera/camera";
import { OverlayRaster } from "./overlayRaster";

afterEach(() => vi.unstubAllGlobals());
it("stamps only actually rendered levels; a single dirty middle level owns both ends", () => {
  vi.stubGlobal("GPUTextureUsage", { RENDER_ATTACHMENT:1, TEXTURE_BINDING:2 });
  vi.stubGlobal("GPUBufferUsage", { UNIFORM:1, COPY_DST:2 });
  vi.stubGlobal("GPUShaderStage", { VERTEX:1 });
  const starts: {label:string; timestampWrites?:GPURenderPassTimestampWrites}[] = [];
  let submits = 0, requests = 0;
  const device = {
    createTexture: () => ({createView:() => ({})}), createBindGroupLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer: () => ({}), createShaderModule: () => ({getCompilationInfo: async () => ({messages:[]})}),
    createPipelineLayout: () => ({}), createRenderPipeline: () => ({}),
    createCommandEncoder: () => ({beginRenderPass:(options:typeof starts[number]) => {starts.push(options);return {end(){}};},finish:()=>({})}),
    queue: {submit:()=>{submits++;}},
  };
  const overlay = new OverlayRaster(device as unknown as GPUDevice), s = defaultCamera(), key = {} as GPUQuerySet;
  const writes = () => {requests++; return {querySet:key, beginningOfPassWriteIndex:2, endOfPassWriteIndex:3};};
  overlay.update(s, 1, writes);
  expect(starts.map(o=>o.timestampWrites)).toEqual([{querySet:key,beginningOfPassWriteIndex:2},undefined,{querySet:key,endOfPassWriteIndex:3}]);
  starts.length = 0; overlay.update(s, 1, writes);
  expect(starts).toHaveLength(0);expect(requests).toBe(1);expect(submits).toBe(1);
  overlay.levels[1].texPerPx=0;overlay.update(s,1,writes);
  expect(starts.map(o=>[o.label,o.timestampWrites])).toEqual([["overlay level 1",{querySet:key,beginningOfPassWriteIndex:2,endOfPassWriteIndex:3}]]);
});
