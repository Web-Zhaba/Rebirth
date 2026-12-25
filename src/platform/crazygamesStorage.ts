import type { Storage } from "../sim/handler";
import { saveNamespaceV5, type SaveStorage } from "../sim/saveNamespace";
import type { SaveV5 } from "../sim/worldTypes";

type CrazyData = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
const KEY = "rebirth.town";
const DATA_LIMIT = 1024 * 1024;

// One compressed value keeps each town snapshot atomic and leaves room for mature settlements.
export function crazyGamesStorage(data: CrazyData): Storage {
  return compressedStorage(data,KEY);
}
export function crazyGamesStorageV5(data:CrazyData):SaveStorage<SaveV5> & {readLegacyRaw():string|null} {
  const ns=saveNamespaceV5("crazygames");
  return {...compressedStorage<SaveV5>(data,ns.portalKey,[KEY,ns.deferredPortalKey]),readLegacyRaw:()=>data.getItem(ns.deferredPortalKey)??data.getItem(KEY)};
}
function compressedStorage<S>(data:CrazyData,key:string,retained:readonly string[]=[]):SaveStorage<S> {
  return {
    async get() {
      const encoded = data.getItem(key);
      if (encoded === null) return null;
      try {
        const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
        const json = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        return JSON.parse(await new Response(json).text());
      } catch {
        return encoded; // Keep the unreadable save available for download in the recovery screen.
      }
    },
    async put(save) {
      const gzip = new Blob([JSON.stringify(save)]).stream().pipeThrough(new CompressionStream("gzip"));
      const bytes = new Uint8Array(await new Response(gzip).arrayBuffer());
      let binary = "";
      for (let start = 0; start < bytes.length; start += 8192) {
        binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
      }
      const encoded = btoa(binary);
      const envelope:Record<string,string>={[key]:""};
      for(const savedKey of retained){const old=data.getItem(savedKey);if(old!==null)envelope[savedKey]=old;}
      if (encoded.length + JSON.stringify(envelope).length > DATA_LIMIT) {
        throw new Error("Town save exceeds the CrazyGames Data limit");
      }
      data.setItem(key, encoded);
    },
    async clear() {
      data.removeItem(key);
    },
  };
}
