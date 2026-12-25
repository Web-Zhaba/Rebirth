import { describe,it,expect,vi } from "vitest";
import { CANON_HASH,CANON_FACTIONS,CANON_NODES,INDEPENDENT_NODES,INITIAL_RELATIONS,validateCanon } from "./worldCanon";
import { makeWorld,worldSummary,includeIndependentCommunities,canonicalRegion,foundingPreview,validateFoundRequest,applyFoundingGeography,
  CANON_SEED,canonRoster,validWorldIdentities } from "./worldSeed";
import { distanceKm,isCanonLand } from "./canon/earth";
import { cellsInBounds,cellIdAt,influenceAt,recalculateAffectedCells } from "./worldTerritory";
import { regionalAdjacency } from "./canonRegionSurvey";
import { CANON_VERSION,type LngLat,type FoundRequest } from "./worldTypes";

const local:LngLat=[6.7,51.15], remote:LngLat=[-122.47,45.55];
const req=(lngLat=local,factionId="faction.masonry"):FoundRequest=>({name:"Новый город",lngLat,factionId,clientNonce:"test:001",canonVersion:CANON_VERSION});
const dry=(lngLat:LngLat)=>({lngLat,dry:true});
describe("frozen Earth canon",()=>{
  it("pins 19 complete bilingual cards, 57 unique dry pads, 7 treaties and 2 disputes",()=>{
    expect(CANON_HASH).toBe("7af654ecb985b7d848e9cb128975531999e5faf638b290e2ee91655a5974305e");
    expect(validateCanon()).toEqual([]);expect(CANON_NODES).toHaveLength(57);
    for(const f of CANON_FACTIONS){
      for(const field of [f.name,f.region,f.leader,f.symbol,f.policy,...f.nodes.map(n=>n.name)])expect(field.every(Boolean)).toBe(true);
      expect(f.nodes.map(n=>n.population)).toEqual(f.nodes[0].eraId===3?[5200,1800,1200]:[3000,1500,1000]);
      expect(f.nodes.map(n=>n.eraId)).toEqual([f.nodes[0].eraId,2,1]);
      for(const n of f.nodes)expect(isCanonLand(n.lngLat)).toBe(true);
    }
    expect(INITIAL_RELATIONS.filter(r=>r.kind==="trade")).toHaveLength(7);
    expect(INITIAL_RELATIONS.filter(r=>r.kind==="dispute")).toHaveLength(2);
    expect(validateCanon([...CANON_FACTIONS.slice(1),CANON_FACTIONS[1]]).length).toBeGreaterThan(0);
  });
  it("time, reload, founding point, and record iteration order cannot generate another state",()=>{
    const now=vi.spyOn(Date,"now").mockImplementation(()=>{throw Error("clock access");});
    try{
      const a=makeWorld(),b=makeWorld();expect(a).toEqual(b);
      expect(()=>makeWorld(42)).toThrow();expect(()=>makeWorld(CANON_SEED,"bad" as typeof CANON_VERSION)).toThrow();
      for(const r of [req(),req(remote,"faction.lakes")]){
        const f=applyFoundingGeography(a,r,dry(r.lngLat));expect(f.allowed).toBe(true);
        if(!f.allowed)throw Error(f.reason);
        expect(Object.values(f.world.settlements).filter(x=>x.id!==f.settlementId)).toEqual(Object.values(a.settlements));
        expect(validWorldIdentities(f.world)).toBe(true);
      }
      b.settlements=Object.fromEntries(Object.entries(b.settlements).reverse());
      expect(worldSummary(JSON.parse(JSON.stringify(b)))).toEqual(worldSummary(a));
      expect(a.playerSettlementId).toBe("");expect(Object.keys(a.settlements)).toHaveLength(57);
    }finally{now.mockRestore();}
  });
  it("derives 19 optional independent fixed sites just once and never mints batches",()=>{
    const a=makeWorld(),b=includeIndependentCommunities(a);expect(Object.keys(b.settlements)).toHaveLength(76);
    expect(Object.keys(a.settlements)).toHaveLength(57);
    for(const n of INDEPENDENT_NODES){expect(n.ownerId).toBeNull();expect(isCanonLand(n.lngLat)).toBe(true);}
    b.settlements[INDEPENDENT_NODES[0].id].population=1;
    expect(includeIndependentCommunities(b)).toEqual(b);
  });
  it("indexes only canonical near settlements without loading houses, using live population",()=>{
    const w=includeIndependentCommunities(makeWorld()),p=CANON_NODES[0].lngLat;
    const o={lng:p[0],lat:p[1]},r=canonicalRegion(w,o);
    expect(r.neighbors.map(n=>n.id)).toContain(CANON_NODES[0].id);
    expect(r.neighbors.every(n=>!n.local&&!n.economy&&!n.scene)).toBe(true);
    w.settlements[CANON_NODES[0].id].population=99;
    expect(canonicalRegion(w,o).neighbors[0].population).toBe(99);
    expect(canonicalRegion(w,{lng:0,lat:0}).neighbors).toEqual([]);
  });
  it("keeps spheres, legal control and water separate, including at the seam",()=>{
    const w=makeWorld();
    for(const n of CANON_NODES)expect(influenceAt(n.lngLat,w)).toMatchObject({kind:"sphere",ownerId:n.ownerId,sphereId:n.ownerId});
    expect(influenceAt(local,w)).toMatchObject({kind:"sphere",ownerId:null,sphereId:"faction.masonry"});
    expect(influenceAt([-87,42],w).kind).toBe("water");
    expect(influenceAt([0,-85],w).kind).toBe("restricted");
    expect(influenceAt([9,24],w).kind).toBe("restricted");expect(influenceAt([86,32.1],w).kind).toBe("restricted");
    expect(influenceAt([180,-17],w)).toEqual(influenceAt([-180,-17],w));
    const across=cellsInBounds([170,-25,-165,-12],3,w);
    expect(across.length).toBeGreaterThan(0);
    expect(across.every(c=>isCanonLand(c.center)&&c.bounds[0]<=c.bounds[2]&&(c.center[0]>169||c.center[0]<-164))).toBe(true);
    expect(new Set(across.map(x=>x.cellId)).size).toBe(across.length);
    // The old continental overlap no longer creates a vast disputed zone near the straits.
    expect(cellsInBounds([20,36,47,45],3,w).some(c=>c.contested)).toBe(false);
    const c=cellIdAt(local);w.territory[c]={cellId:c,ownerId:null,sphereId:"faction.masonry",contested:true};
    expect(influenceAt(local,w).contested).toBe(true);
    expect(foundingPreview(w,"faction.masonry",local)).toMatchObject({reason:"disputed"});
  });
  it("fails closed: foreign, occupied, bad geometry, forged survey, missing/duplicate/stale request",()=>{
    const w=makeWorld();
    expect(foundingPreview(w,"faction.nile",local)).toEqual({allowed:false,reason:"foreign-sphere"});
    expect(foundingPreview(w,CANON_NODES[0].ownerId!,CANON_NODES[0].lngLat)).toMatchObject({reason:"occupied"});
    expect(foundingPreview(w,"faction.masonry",[5,95])).toMatchObject({reason:"invalid-coordinate"});
    expect(validateFoundRequest(w,req(),null)).toMatchObject({reason:"unverified-site"});
    expect(validateFoundRequest(w,req(),dry([1,1]))).toMatchObject({reason:"unverified-site"});
    expect(validateFoundRequest(w,req(),{lngLat:local,dry:false})).toMatchObject({reason:"water"});
    expect(validateFoundRequest(w,req(),{...dry(local),buildable:false})).toMatchObject({reason:"restricted"});
    expect(validateFoundRequest(w,{...req(),name:"  "},dry(local))).toMatchObject({reason:"bad-request"});
    expect(validateFoundRequest(w,{...req(),site:{forest:NaN,rock:0,water:0}},dry(local))).toMatchObject({reason:"bad-request"});
    expect(validateFoundRequest(w,{...req(),clientNonce:""},dry(local))).toMatchObject({reason:"bad-request"});
    expect(validateFoundRequest(w,{...req(),canonVersion:"old" as typeof CANON_VERSION},dry(local))).toMatchObject({reason:"unknown-canon"});
    const f=applyFoundingGeography(w,req(),dry(local));if(!f.allowed)throw Error(f.reason);
    expect(validateFoundRequest(f.world,req(),dry(local))).toMatchObject({reason:"already-founded"});
    expect(f.world.money).toEqual(w.money);expect(f.world.territory[cellIdAt(local)].ownerId).toBe("faction.masonry");
  });
  it("requires a free charter or own sphere; a remote site is not a new local market",()=>{
    const w=makeWorld();
    const neutral=cellsInBounds([-180,-60,180,69],1).find(c=>c.kind==="charter"&&foundingPreview(w,"faction.lakes",c.center).allowed)!;
    expect(neutral).toBeDefined();expect(foundingPreview(w,"faction.nile",neutral.center)).toMatchObject({allowed:true});
    expect(foundingPreview(w,"faction.lakes",remote)).toMatchObject({allowed:true,accessibility:"remote"});
    const bad=structuredClone(w);bad.territory[cellIdAt(local)]={...influenceAt(local),ownerId:"faction.nile"};
    expect(foundingPreview(bad,"faction.masonry",local)).toMatchObject({reason:"foreign-control"});
  });
  it("incrementally updates a handover without transferring culture or changing canonical anchors",()=>{
    const w=makeWorld(),n=w.settlements[CANON_NODES[0].id],culture=n.cultureId;
    const old=structuredClone(w.territory);n.ownerId="faction.nile";
    const delta=recalculateAffectedCells(w,[n.id]);expect(delta.length).toBeGreaterThan(0);expect(delta.length).toBeLessThanOrEqual(9);
    expect(influenceAt(n.lngLat,w).ownerId).toBe(n.ownerId);expect(n.cultureId).toBe(culture);
    for(const k of Object.keys(old))if(!delta.includes(k))expect(w.territory[k]).toEqual(old[k]);
    expect(recalculateAffectedCells(w,[n.id])).toEqual([]);
  });
  it("never treats a commercial agreement as a surveyed overland or ocean route",()=>{
    const w=makeWorld();expect(regionalAdjacency(w,{neighbors:[]})).toEqual([]);
    const [a,b]=CANON_NODES, mid:LngLat=[0,0];
    const l={from:a.id,to:b.id,level:"path" as const,sections:[{bridge:false,points:[[...a.lngLat],[...mid]] as [number,number][]}]};
    expect(regionalAdjacency(w,{neighbors:[],links:[l]})).toEqual([]);
    const verified={...l,sections:[{bridge:false,points:[[...a.lngLat],[...b.lngLat]] as [number,number][]}]};
    expect(regionalAdjacency(w,{neighbors:[],links:[verified]})[0]?.kind).toBe("surveyed-road");
    expect(distanceKm([179.9,0],[-179.9,0])).toBeLessThan(23);
  });
  it("rejects forged canon IDs and relocated fixed nodes while accepting legitimate new leaders",()=>{
    const f=applyFoundingGeography(makeWorld(),req(),dry(local));if(!f.allowed)throw Error(f.reason);
    const w=f.world,c=CANON_FACTIONS[0];w.factions[c.id].leaderId="leader."+c.key+".02";expect(validWorldIdentities(w)).toBe(true);
    expect(canonRoster(Object.keys(w.factions),[...Object.keys(w.settlements),"settlement.fiction.01"],CANON_SEED)).toBe(false);
    w.settlements[c.capitalId].lngLat=[1,1];expect(validWorldIdentities(w)).toBe(false);
  });
});
