import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import { calendar } from "../../sim/clock";
import { frame, gameMinPerSec, gameNow, state } from "../../simClient";
import type { Frame } from "../../world/frame";
import type { Engine } from "../../engine/engine";
import { enuAt, geodeticToEcef } from "../../engine/geo/ellipsoid";
import { streetLampOf, selectStreetLamps, type StreetLamp } from "./streetLamps";
import { FOOT_VERTEX_FLOATS, TOWN_VERTEX_FLOATS, TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { buildChunkedMesh } from "../../engine/scene/townChunks";
import { EXAGGERATION } from "../../engine/terrain/terrain";
import { lightOpacity } from "../../map/life";
import { buildAnimalModel } from "../../map/animalModels";
import type { WildAnimal } from "../../sim/wildlife";
import type { Model, WorkSpot } from "../../map/modelGeometry";
import { coverOf, demoModelItems, isFlatRoad, keyOf, lampOf, modelEmitters, quantise, seatedModelOf, type Emitter, type ModelItem } from "../../map/modelItems";
import { ruinWallModel } from "../../map/ruinsGeometry";
import { attachRoadside } from "./regionalWayposts";
import { attachNeighborTowns } from "./neighborTowns";
import { liveTownSeated } from "./foundingScene";
import { buildingItems } from "../layers/buildings";
import { shelterItems } from "../layers/shelters";
import { fieldModelItems } from "../layers/fieldModels";
import { wildFoodItems } from "../layers/wildFood";
import { fieldPatchItems } from "../layers/fieldPatches";
import { roadItems } from "../layers/roads";
import { ruinWallPieces } from "../layers/ruins";
import { ruinsAutoShown, ruinsShown } from "../ruinsShown";
import { mppAtZoom } from "../view";
import { seatedWorkSpots } from "../workSpots";
import { GroundSeat } from "./groundSeat";
import { townLight } from "./townLight";
import { townBlend } from "../townEntrance";
import { WildlifeAttackMotion, WildlifeMotion } from "./wildlifeMotion";

// The town's buildings and built roads on the engine (scene/townMesh.ts), from the same items and model builders as the
// old three.js layer (map/modelItems.ts): each item's model is seated on the engine's ground, projected once into the
// origin's east/north/up frame in float64 and cached by everything that shapes it; a change of the list re-projects
// only the changed items. Lighting and the window lights follow the game clock every frame; the weather on them is the
// engine's (sky/weather.wgsl).

const RETRY_FRAMES = 20; // while the ground under the town is still streaming, look again this often
const RUIN_WALL_MPP = mppAtZoom(14); // the old walls' extrusion minzoom
const RUIN_CHUNK = 2000; // wall pieces built at a time
const RUIN_BUDGET_MS = 6; // of a frame spent building the walls: a large old city has 100k pieces, over a second's work

interface Pack {
  v: Float32Array<ArrayBuffer>; // TOWN_VERTEX_FLOATS per vertex
  damage?: number;
  i: Uint32Array;
  smoke: [number, number, number][];
  workSpots?: WorkSpot[];
}

export interface ModelOptions {
  light?: { clock: ReadonlySignal<number> };
  debug?: boolean; // every model kind instead of the town (map/modelItems.ts demoModelItems)
}

export function attachModels(engine: Engine, opts: ModelOptions): TownMesh {
  const mesh = new TownMesh(engine.device, engine.target, engine.frameU.layout, engine.hiz);
  engine.drawables.push(mesh);
  attachWildlife(engine, mesh);
  if (!opts.debug) attachRoadside(engine,mesh,projector,merge);
  if (!opts.debug) attachNeighborTowns(engine,mesh,projector,merge);
  const fieldItems = fieldModelItems(opts.light?.clock);
  const items: ReadonlySignal<ModelItem[]> = opts.debug ? signal(demoModelItems()) : computed(() => [...buildingItems.value, ...shelterItems.value, ...roadItems.value, ...fieldPatchItems.value, ...wildFoodItems.value, ...fieldItems.value]);
  if (opts.debug && import.meta.env.DEV) Object.assign(window, { modelItems: items });
  const cache = new Map<string, Pack>();
  let seatedRoads: Pack[] = [];
  let seatedBuildings: Pack[] = [];
  const shelterPatches: { at: number; pack: Pack; vertices: Float32Array<ArrayBuffer> }[] = [];
  let originKey = "";
  let streetLamps: StreetLamp[] = [];
  let dirty = true;
  let culturalFar=false,hasStyled=false;
  let wait = 0;
  let ruinsDirty = true;
  let ruinsWait = 0;
  let ruinsJob: { tf: Frame; pieces: { quad: [number, number][]; h: number }[]; at: number; packs: Pack[]; frames: number } | null = null;
  const seat = new GroundSeat(engine);
  const ruinsSeat = new GroundSeat(engine);

  effect(() => {
    hasStyled=items.value.some(it=>!!it.styleId);
    if (!frame.value) liveTownSeated.value = false;
    dirty = true;
  });
  effect(() => {
    void ruinWallPieces.value;
    void frame.value;
    ruinsDirty = true;
  });

  // The old city's broken walls: a model of every piece, rebuilt when the revealed old world changes. Built only while
  // they are shown and only on the final ground (one build, not one per page as the ground sharpens), a slice per frame.
  const startRuins = (tf: Frame) => {
    const list = ruinWallPieces.peek();
    ruinsSeat.cover(coverOf(list).map(([x, y]) => latLng(tf, x, y)));
    if (!ruinsSeat.settled()) return false;
    ruinsJob = { tf, pieces: list.flatMap((f) => f.pieces ?? []), at: 0, packs: [], frames: 0 };
    return true;
  };
  const stepRuins = () => {
    const job = ruinsJob!;
    const { tf, pieces } = job;
    const ground = (x: number, y: number) => {
      const [a, b] = tf.toLngLat(x, y);
      return engine.groundAt(b, a) ?? 0;
    };
    const project = projector(tf);
    const t0 = performance.now();
    while (job.at < pieces.length && performance.now() - t0 < RUIN_BUDGET_MS) {
      job.packs.push(project(ruinWallModel(pieces.slice(job.at, job.at + RUIN_CHUNK), ground), 0));
      job.at += RUIN_CHUNK;
    }
    job.frames++;
    if (job.at < pieces.length) return;
    const t1 = performance.now();
    mesh.setRuins(merge(job.packs));
    ruinsSeat.seated();
    ruinsJob = null;
    const ms = performance.now() - t1;
    if (import.meta.env.DEV && pieces.length > 10_000) console.info(`[models] ruins: ${pieces.length} pieces over ${job.frames} frames, last one ${Math.round(ms)} ms`);
  };

  const rebuild = (tf: Frame) => {
    const [lng0, lat0] = tf.toLngLat(0, 0);
    const key = `${lng0},${lat0}`;
    if (key !== originKey) {
      originKey = key;
      cache.clear();
      streetLamps = [];
      mesh.setOrigin(lat0, lng0);
    }
    const list = items.peek();
    // The ground under every item must be there first (the last meshes stay meanwhile).
    const ground = (x: number, y: number) => {
      const [a, b] = tf.toLngLat(x, y);
      return engine.groundAt(b, a);
    };
    const cover = coverOf(list);
    if (cover.some(([x, y]) => ground(x, y) === null)) return false;
    seat.cover(cover.map(([x, y]) => latLng(tf, x, y)));
    const finer = seat.finer();
    if (finer) cache.clear(); // the cached models sit on coarser ground than has come since
    const t0 = performance.now();
    let built = 0;
    seat.seated();
    const project = projector(tf);
    const used = new Set<string>();
    const roads: Pack[] = [];
    const buildings: Pack[] = [];
    const smoke: Emitter[] = [];
    let offset = 0;
    const finishes: { at: number; pack: Pack }[] = [];
    const raisingShelters = shelterPatches.length > 0 || townBlend() < .22;
    shelterPatches.length = 0;
    const workSpots = new Map<number, readonly WorkSpot[]>();
    const seatAt = (x: number, y: number) => ground(x, y) ?? 0;
    for (const raw of list) {
      const it=raw.styleId&&culturalFar?{...raw,lod:"far" as const}:raw;
      const p = it.style === "road" ? 1 : quantise(it.progress);
      const k = keyOf(it, p, EXAGGERATION);
      used.add(k);
      let pack = cache.get(k);
      if (!pack) {
        const model = seatedModelOf({ ...it, progress: p }, seatAt);
        pack = project(model, p >= 1 ? lampOf(it) : 0); cache.set(k, pack); built++;
      }
      if (isFlatRoad(it)) roads.push(pack);
      else {
        buildings.push(pack);
        if (it.style === "shelter" && raisingShelters) {
          shelterPatches.push({ at: offset, pack, vertices: pack.v.slice() });
        }
        if (it.damage !== pack.damage) {
          // The original facade pattern fits in 6 bits. Keep its exact integer
          // below the damage code so repairs restore the cached mesh losslessly.
          const tag = (it.damage ?? 0) << 6;
          for (let j = 12; j < pack.v.length; j += TOWN_VERTEX_FLOATS) pack.v[j] = (pack.v[j] & 63) | tag;
          pack.damage = it.damage;
          finishes.push({ at: offset, pack });
        }
        offset += pack.v.byteLength;
      }
      for (const [x, y, z] of pack.smoke) smoke.push({ id: it.id, kind: it.kind, style: it.style, lamp: it.lamp, x, y, z });
      if (!opts.debug && pack.workSpots && typeof it.id === "number") workSpots.set(it.id, pack.workSpots);
    }
    for (const k of [...cache.keys()]) if (!used.has(k)) cache.delete(k);
    if (!samePacks(seatedRoads, roads)) {
      const merged = merge(roads);
      const chunked = buildChunkedMesh(merged.vertices, merged.indices, TOWN_VERTEX_FLOATS, 256);
      mesh.setRoads({ vertices: chunked.vertices, indices: chunked.indices }, chunked.chunks);
      seatedRoads = roads;
    }
    if (!samePacks(seatedBuildings, buildings)) {
      const merged = merge(buildings);
      const chunked = buildChunkedMesh(merged.vertices, merged.indices, TOWN_VERTEX_FLOATS, 128);
      mesh.setBuildings({ vertices: chunked.vertices, indices: chunked.indices }, chunked.chunks);
      seatedBuildings = buildings;
    } else {
      for (const { at, pack } of finishes) mesh.patchBuilding(at, pack.v);
    }
    streetLamps = list.flatMap(it => {
      const lamp = streetLampOf(it, tf, seatAt);
      return lamp ? [lamp] : [];
    });
    modelEmitters.value = smoke;
    seatedWorkSpots.value = { frame: tf, buildings: workSpots };
    liveTownSeated.value = true;
    const ms = performance.now() - t0;
    if (import.meta.env.DEV && ms > 100) console.info(`[models] rebuilt ${built} of ${list.length} in ${Math.round(ms)} ms${finer ? " (finer ground)" : ""}`);
    return true;
  };

  engine.onBeforeFrame(() => {
    const tf = frame.peek();
    if(hasStyled){const mpp=engine.metersPerPixel();const far=culturalFar?mpp>1.0:mpp>1.7;
      if(far!==culturalFar){culturalFar=far;dirty=true;wait=0;}}
    // Finer ground under the town than it was seated on (pages still streaming at the first build): seat it again.
    if (!dirty && wait-- <= 0) {
      wait = RETRY_FRAMES;
      if (seat.finer()) (dirty = true), (wait = 0);
    }
    if (!ruinsDirty && ruinsWait-- <= 0) {
      ruinsWait = RETRY_FRAMES;
      if (ruinsSeat.finer()) (ruinsDirty = true), (ruinsWait = 0);
    }
    if (tf && dirty && wait-- <= 0) {
      if (rebuild(tf)) dirty = false;
      else wait = RETRY_FRAMES;
    }
    // The survey places temporary shelters only once the town exists. Raise
    // them from their seated footprint without re-uploading the whole town.
    if (shelterPatches.length) {
      const rise = Math.min(1, townBlend() / .22);
      for (const { at, pack, vertices } of shelterPatches) {
        for (let i = 0; i < vertices.length; i += TOWN_VERTEX_FLOATS) {
          const height = pack.v[i + 13];
          vertices[i + 2] = pack.v[i + 2] - (1 - rise) * (height + .08);
          vertices[i + 13] = height * rise;
        }
        mesh.patchBuilding(at, vertices, true);
      }
      if (rise === 1) shelterPatches.length = 0;
    }
    const mpp = engine.metersPerPixel();
    mesh.ruinsShown = (ruinsShown.peek() || ruinsAutoShown.peek()) && mpp <= RUIN_WALL_MPP;
    if (tf && mesh.ruinsShown && ruinsDirty && ruinsWait-- <= 0) {
      if (startRuins(tf)) ruinsDirty = false;
      else ruinsWait = RETRY_FRAMES;
    }
    if (ruinsJob && mesh.ruinsShown) stepRuins();
    // Light: the engine's sun in the town frame, blended towards a fixed light as it sets (the old layer's look).
    const { light, strength, daylight } = townLight(mesh.toLocal(engine.light(engine.state).sun));
    const clock = opts.light?.clock.peek();
    const cal = clock === undefined ? null : calendar(clock);
    const hour = cal ? cal.hour + cal.minute / 60 : 12;
    const lamps = townBlend();
    mesh.look = {
      sunStrength: strength,
      light,
      daylight,
      lamps: cal ? [lightOpacity("house", hour) * lamps, lightOpacity("work", hour) * lamps, lightOpacity("tavern", hour) * lamps] : [0, 0, 0],
    };
    engine.frameU.localLights = tf && engine.state.distance < 230
      ? selectStreetLamps(streetLamps, mesh.look.lamps, engine.view?.eye, daylight)
      : [];
  });
  return mesh;
}

// Model in town metres -> vertices in the origin's east/north/up frame (f64 maths, stored f32).
function projector(tf: Frame): (m: Model, lamp: number) => Pack {
  const [lng0, lat0] = tf.toLngLat(0, 0);
  const o = geodeticToEcef(lat0, lng0, 0);
  const { east, north, up } = enuAt(lat0, lng0);
  return (m: Model, lamp: number): Pack => {
    const p = m.positions;
    const n = p.length / 3;
    const v = new Float32Array(n * TOWN_VERTEX_FLOATS);
    for (let k = 0; k < n; k++) {
      const [lng, lat] = tf.toLngLat(p[k * 3], p[k * 3 + 1]);
      const e = geodeticToEcef(lat, lng, p[k * 3 + 2]);
      const dx = e[0] - o[0];
      const dy = e[1] - o[1];
      const dz = e[2] - o[2];
      const at = k * TOWN_VERTEX_FLOATS;
      v[at] = dx * east[0] + dy * east[1] + dz * east[2];
      v[at + 1] = dx * north[0] + dy * north[1] + dz * north[2];
      v[at + 2] = dx * up[0] + dy * up[1] + dz * up[2];
      for (let j = 0; j < 3; j++) (v[at + 3 + j] = m.normals[k * 3 + j]), (v[at + 6 + j] = m.colors[k * 3 + j]);
      for (let j = 0; j < 4; j++) v[at + 9 + j] = m.facade[k * 4 + j];
      v[at + 13] = p[k * 3 + 2] - (m.lift?.[k] ?? 0);
      v[at + 14] = lamp;
    }
    return { v, i: Uint32Array.from(m.indices), smoke: m.smoke ?? [], workSpots: m.workSpots };
  };
}

function latLng(tf: Frame, x: number, y: number): [number, number] {
  const [lng, lat] = tf.toLngLat(x, y);
  return [lat, lng];
}

const samePacks = (a: readonly Pack[], b: readonly Pack[]): boolean => a.length === b.length && a.every((p, i) => p === b[i]);

function merge(list: readonly Pack[]): TownMeshData {
  let nv = 0;
  let ni = 0;
  for (const p of list) (nv += p.v.length / TOWN_VERTEX_FLOATS), (ni += p.i.length);
  const vertices = new Float32Array(nv * TOWN_VERTEX_FLOATS);
  const indices = new Uint32Array(ni);
  let v = 0;
  let k = 0;
  for (const p of list) {
    vertices.set(p.v, v * TOWN_VERTEX_FLOATS);
    for (let j = 0; j < p.i.length; j++) indices[k + j] = p.i[j] + v;
    v += p.v.length / TOWN_VERTEX_FLOATS;
    k += p.i.length;
  }
  return { vertices, indices };
}

// Wildlife uses a separate mesh so simulation updates never invalidate town geometry.
// Bake a neutral pose plus four stride extremes. Render the in-between positions
// and normals into one reusable vertex buffer; the indices stay fixed while
// the same animals are visible. Rebuild GPU buffers only when topology changes.
const STRIDE: Record<WildAnimal["kind"],number> = {
  bear:.70, wolf:.61, fox:.40, arcticFox:.34, lion:.58, jaguar:.50, snowLeopard:.46,
  deer:.61, moose:.90, reindeer:.72, ibex:.54, gazelle:.49,
  hare:.24, tapir:.42, capybara:.24, crocodile:.42,
};
function attachWildlife(engine: Engine, town: TownMesh): void {
  const mesh = new TownMesh(engine.device, engine.target, engine.frameU.layout);
  engine.drawables.push({ update: (view, e) => mesh.update(view, e), draw: pass => mesh.draw(pass) });
  const baked = new Map<string, Pack>();
  let tf: Frame | null = null;
  let previous = "";
  let topology = "";
  let previousParts: string[] = [];
  let gallery: readonly WildAnimal[] | undefined;
  let data: TownMeshData = {vertices:new Float32Array(0),indices:new Uint32Array(0)};
  if (import.meta.env.DEV) Object.assign(window, {
    wildlifeGallery: (animals?: readonly WildAnimal[]) => { gallery = animals; previous = ""; },
  });
  const poses = [[0,0],[0,1],[1,0],[0,-1],[-1,0]] as const;
  const pack = (kind: WildAnimal["kind"], phase: number): Pack => {
    const key=kind+"/"+phase;
    let p=baked.get(key);
    if(p) return p;
    const [step,swing]=poses[phase];
    const m=buildAnimalModel(kind,0,0,0,90,step,swing);
    const v=new Float32Array(m.positions.length/3*TOWN_VERTEX_FLOATS);
    for(let i=0;i<m.positions.length/3;i++){
      const j=i*TOWN_VERTEX_FLOATS;
      for(let q=0;q<3;q++){
        v[j+q]=m.positions[i*3+q]; v[j+q+3]=m.normals[i*3+q]; v[j+q+6]=m.colors[i*3+q];
      }
      v[j+13]=m.positions[i*3+2];
    }
    p={v,i:Uint32Array.from(m.indices),smoke:[]};
    baked.set(key,p);
    return p;
  };
  const quad = [-1,-1, 1,-1, 1,1, -1,-1, 1,1, -1,1];
  const feet = new Float32Array(16 * 6 * FOOT_VERTEX_FLOATS);
  const motion = new WildlifeMotion();
  const attacks = new WildlifeAttackMotion();
  let next = 0;
  let motionFrame: Frame | null = null;
  engine.onBeforeFrame(now => {
    mesh.look=town.look;
    const f=frame.peek();
    const camera=engine.state;
    const snapshot=state.peek();
    const live=snapshot?.wildlife;
    const clock=gameNow(),rate=gameMinPerSec();
    if(f!==motionFrame){ motion.update(undefined,undefined,0); attacks.update(undefined,undefined,0,0); motionFrame=f; }
    // Observe every snapshot even when the camera is zoomed out. A returning
    // animal must not animate from an old location or from another settlement.
    motion.update(gallery ? undefined : live,snapshot?.gameMinutes,clock,{gameMinPerSec:rate,stride:p=>STRIDE[p.kind as WildAnimal["kind"]]??.5});
    attacks.update(gallery?undefined:snapshot?.combatAnimals,gallery?undefined:snapshot?.gameMinutes,clock,rate,id=>motion.hasTravel(id));
    const mpp=engine.metersPerPixel();
    const close=mpp<1.15;
    const remains=Object.values(snapshot?.wildlifeLoot ?? {});
    const corpses: WildAnimal[]=remains.map(a=>({id:a.id,kind:a.kind,x:a.x,y:a.y,homeX:a.x,homeY:a.y,heading:a.heading,state:"idle"}));
    const animals=gallery ?? (corpses.length ? [...live ?? [], ...corpses] : live);
    if(!f || !camera || !close || !animals?.length){
      if(topology) {
        topology=previous=""; previousParts=[];
        data={vertices:new Float32Array(0),indices:new Uint32Array(0)};
        mesh.setBuildings(data); mesh.setFootShadows(feet,0);
      }
      return;
    }
    const [lon,lat]=f.toLngLat(0,0);
    if(f!==tf){ mesh.setOrigin(lat,lon); tf=f; previous=""; previousParts=[]; }
    // Full display rate for nearby, readable models. Tiny distant models get
    // 30 Hz interpolation, avoiding unnecessary uploads at high camera zoom.
    if(mpp>.15 && now<next) return;
    next=now+1000/30;
    const [cx,cy]=f.toLocal(camera.lng,camera.lat);
    const radius=gallery?48:145;
    const selected=animals.map(current=>{
      const fallen=!gallery&&snapshot?.wildlifeLoot?.[current.id]!==undefined;
      const a=gallery||fallen?current:motion.at(current);
      return {current,a,fallen,d:(a.x-cx)**2+(a.y-cy)**2};
    }).filter(a=>a.d<radius*radius).sort((a,b)=>a.d-b.d).slice(0,16).sort((a,b)=>a.a.id-b.a.id);
    const keyParts:string[]=[];
    const visible:{a:WildAnimal;g:number;phase:number;strength:number;fallen:boolean;lunge:number}[]=[];
    for(const {a,current,fallen} of selected){
      const [lng,lat]=f.toLngLat(a.x,a.y);
      const g=engine.groundAt(lat,lng);
      if(g===null) continue;
      const attack=!gallery&&snapshot?.combatAnimals?.[a.id]?.phase==="attack";
      const gait=gallery||fallen||attack&&!motion.moving(current)?{phase:0,strength:0}:motion.gait(current,STRIDE[a.kind]);
      const lunge=!gallery&&!fallen?attacks.lunge(a.id,clock):0;
      visible.push({a,g,...gait,fallen,lunge});
      keyParts.push([a.id,a.kind,a.x,a.y,a.heading,g,gait.phase,gait.strength,fallen,lunge].join(":"));
    }
    const key=keyParts.join("|");
    const layout=visible.map(({a})=>a.id+":"+a.kind).join("|");
    if(key===previous && layout===topology) return;
    previous=key;
    const changed=layout!==topology;
    if(changed){
      topology=layout;
      data=merge(visible.map(({a})=>pack(a.kind,0)));
    }
    let at=0,nFeet=0,dirtyStart=Infinity,dirtyEnd=0;
    for(let n=0;n<visible.length;n++){
      const {a,g,phase,strength,fallen,lunge}=visible[n];
      const neutral=pack(a.kind,0).v;
      if(!changed && keyParts[n]===previousParts[n]){
        at+=neutral.length;nFeet+=6;continue;
      }
      dirtyStart=Math.min(dirtyStart,at);dirtyEnd=at+neutral.length;
      const k=Math.floor(phase);
      let p=strength?pack(a.kind,1+k).v:neutral;
      let q=strength?pack(a.kind,1+(k+1)%4).v:neutral;
      // Defensive fallback: all five authored poses have identical topology.
      // Should a future species change that contract, it still renders safely.
      if(p.length!==neutral.length || q.length!==neutral.length) p=q=neutral;
      const t=phase-k,c=Math.cos(a.heading),s=Math.sin(a.heading);
      const wN=1-strength,wP=strength*(1-t),wQ=strength*t;
      const blend=(k:number)=>neutral[k]*wN+p[k]*wP+q[k]*wQ;
      let floor=0;
      if(fallen)for(let i=0;i<neutral.length;i+=TOWN_VERTEX_FLOATS)floor=Math.min(floor,neutral[i+1]);
      const v=data.vertices;
      for(let i=0;i<neutral.length;i+=TOWN_VERTEX_FLOATS){
        const j=at+i;
        const x=blend(i)+lunge;
        let y=blend(i+1),z=blend(i+2),nx=blend(i+3),ny=blend(i+4),nz=blend(i+5);
        if(fallen){ const oy=y,ony=ny;y=-z;z=oy-floor+.03;ny=-nz;nz=ony; }
        v[j]=a.x+c*x-s*y;v[j+1]=a.y+s*x+c*y;v[j+2]=g+z;
        const nl=Math.hypot(nx,ny,nz)||1;
        v[j+3]=(c*nx-s*ny)/nl;v[j+4]=(s*nx+c*ny)/nl;v[j+5]=nz/nl;
        v[j+13]=z;
      }
      at+=neutral.length;
      const small=a.kind==="hare"||a.kind==="arcticFox";
      const sx=small?.37:a.kind==="crocodile"?1.65:.69,sy=small?.22:.39;
      for(let j=0;j<6;j++){
        const u=quad[j*2],w=quad[j*2+1];
        const x=a.x+c*u*sx-s*w*sy,y=a.y+s*u*sx+c*w*sy;
        const [lng,lat]=f.toLngLat(x,y);
        feet.set([x,y,(engine.groundAt(lat,lng)??g)+.045,u,w,.48],nFeet++*FOOT_VERTEX_FLOATS);
      }
    }
    if(changed)mesh.setBuildings(data);
    else if(dirtyEnd>dirtyStart)mesh.patchBuilding(dirtyStart*4,data.vertices.subarray(dirtyStart,dirtyEnd));
    previousParts=keyParts;
    mesh.setFootShadows(feet,nFeet);
  });
}
