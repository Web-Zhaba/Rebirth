/// <reference lib="webworker" />
import { POLL_MS } from "./clock";
import { Handler, type Storage } from "./handler";
import { idbStorage, idbStorageV5, readLegacyIdbV5 } from "./idbStorage";
import type { FromWorker, ToWorker } from "./protocol";
import { remoteSaveStorage } from "./savePort";
import { withResourceSessionV5, RESOURCE_V5_ENABLED } from "./saveNamespace";
import { RESOURCE_V5_PRIVATE_QA } from "./resourceProtocol";
import type {SaveV5} from "./worldTypes";
import {ResourceController} from "./resourceController";
import {independentSavePolicy} from "./resourceRuntime";
import { worldBiome, worldElevation, worldRegion, worldSampler, worldWoodland } from "./worldSampler";

const post = (msg: FromWorker) => self.postMessage(msg);
let portalStorage: Storage;
const storage: Storage = import.meta.env.VITE_PLATFORM === "crazygames" ? {
  get: () => portalStorage.get(),
  put: (save) => portalStorage.put(save),
  clear: () => portalStorage.clear(),
  keepOld: async (raw, version) => { await portalStorage.keepOld?.(raw, version); },
} : idbStorage;
let handler = new Handler(storage, post, worldSampler, worldElevation, worldBiome, worldWoodland, worldRegion, true);
let ownsSave = false;
let opening = false;
let graphicsLoss: Extract<ToWorker, { t: "graphicsLoss" }> | undefined;

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.t === "graphicsLoss") {
    if (!graphicsLoss && Number.isFinite(msg.now)) {
      graphicsLoss = msg;
      void handler.handle(msg);
    }
  } else if (ownsSave || msg.t === "speed" || msg.t === "visibility") {
    void handler.handle(msg);
  } else if (msg.t === "load" && !opening) {
    opening = true;
    void openSession(msg);
  }
};

async function openResourceSession(msg:Extract<ToWorker,{t:"load"}>):Promise<void>{
  try{
    const swiss=import.meta.env.MODE==="swiss-pilot",platform=import.meta.env.VITE_PLATFORM??"standalone";
    if(platform==="crazygames"&&!msg.savePort){post({t:"loadFailed",reason:"unavailable"});return;}
    const store=platform==="crazygames"?remoteSaveStorage<SaveV5>(msg.savePort!):idbStorageV5(swiss);
    const readLegacyRaw=async()=>platform==="crazygames"?msg.legacy:(await readLegacyIdbV5(swiss))??msg.legacy;
    const status=await withResourceSessionV5({enabled:true,locks:navigator.locks,platform,swiss,storage:store,readLegacyRaw,policy:independentSavePolicy},async session=>{
      const blocked=async():Promise<never>=>{throw Error("V4 slot cannot be written in V5");};
      const controller=new ResourceController(session);
      handler=new Handler({get:blocked,put:blocked,clear:blocked},post,worldSampler,worldElevation,worldBiome,worldWoodland,undefined,false,controller);
      // A GPU can fail while acquiring the save lock, before this V5 handler exists.
      if (graphicsLoss) await handler.handle(graphicsLoss);
      ownsSave=true;await handler.handle(msg);
      await new Promise<void>(()=>{});
    });
    if(status==="locked"){msg.savePort?.close();post({t:"loadFailed",reason:"locked"});}
  }catch(e){msg.savePort?.close();console.error("resource save lock:",e);post({t:"loadFailed",reason:"unavailable"});}
}

async function openSession(msg: Extract<ToWorker, { t: "load" }>): Promise<void> {
  if(RESOURCE_V5_ENABLED||RESOURCE_V5_PRIVATE_QA)return openResourceSession(msg);
  try {
    await navigator.locks.request(import.meta.env.MODE === "swiss-pilot" ? "rebirth-swiss-pilot-v1" : "rebirth-save", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        msg.savePort?.close();
        post({ t: "loadFailed", reason: "locked" });
        return;
      }
      if (import.meta.env.VITE_PLATFORM === "crazygames") {
        if (!msg.savePort) {
          post({ t: "loadFailed", reason: "unavailable" });
          return;
        }
        portalStorage = remoteSaveStorage(msg.savePort);
      }
      ownsSave = true;
      await handler.handle(msg);
      // The browser releases this lock when the worker leaves. Hiding the tab must keep its save ownership.
      await new Promise<void>(() => {});
    });
  } catch (e) {
    msg.savePort?.close();
    console.error("save lock:", e);
    post({ t: "loadFailed", reason: "unavailable" });
  }
}

// No-op until a save is loaded or founded.
setInterval(() => handler.tick(Date.now()), POLL_MS);
