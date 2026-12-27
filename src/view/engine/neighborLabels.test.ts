import { afterAll, afterEach, expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import { geodeticToEcef } from "../../engine/geo/ellipsoid";
import { state } from "../../simClient";
import { attachPlaceLabels } from "./placeLabels";

vi.hoisted(() => vi.resetModules());
vi.mock("../../simClient", async () => ({state:(await import("@preact/signals")).signal(null)}));
vi.mock("../placeNames", async () => ({placeLabelsOn:(await import("@preact/signals")).signal(false)}));
afterEach(() => { state.value=null; vi.unstubAllGlobals(); });
it("places living villages as passive atlas text, even without historical tiles", () => {
  class El {
    style = {display:""}; textContent=""; className=""; children:El[]=[];
    constructor(readonly tag:string){}
    setAttribute(){} append(e:El){this.children.push(e);}
    getContext(){return {measureText:()=>({width:60})};}
  }
  vi.stubGlobal("document",{createElement:(tag:string)=>new El(tag)});
  vi.stubGlobal("Worker",class {});
  vi.stubGlobal("navigator",{onLine:false});
  let draw=()=>{},mpp=4;
  const engine={view:{eye:geodeticToEcef(52,6,900)},state:{lat:52,lng:6,distance:900},width:800,height:500,
    metersPerPixel:()=>mpp,groundAt:()=>0,project:()=>[400,250],behindTerrain:()=>false,onAfterDraw:(fn:()=>void)=>{draw=fn;}};
  const container=new El("div");
  state.value={region:{neighbors:[{id:"o",lng:6,lat:52,name:["Orvelte","Orvelte"]}]}} as unknown as NonNullable<typeof state.value>;
  attachPlaceLabels(engine as unknown as Engine,container as unknown as HTMLElement);
  draw();
  const [layer]=container.children,[label]=layer.children;
  expect(layer.className).toBe("engine-place-labels");
  expect([label.tag,label.className,label.textContent]).toEqual(["div","engine-place-label","Orvelte"]);
  expect(label).not.toHaveProperty("onclick");
  mpp=400;draw();
  expect(label.style.display).toBe("none");
});

// Release fixture-only modules before reusing this worker for unrelated tests.
afterAll(() => {
  vi.doUnmock("../../simClient");
  vi.doUnmock("../placeNames");
  vi.resetModules();
});
