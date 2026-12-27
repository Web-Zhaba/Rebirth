import {sealCheckpointGeometry} from "./saveGeometry";
import { bookResearchMultiplier } from "./resourceCampaign";
import type {SaveV4,City} from "./types";
import type {WeatherState} from "./weather";
import {V5_CAPTURE_CHECKPOINTS,type ResourceSession} from "./saveNamespace";
import type {ResourceRequest} from "./resourceProtocol";
import type {Cmd} from "./protocol";
import type {CmdOutcome} from "./commands";
import {applyCmd} from "./commands";
import {parseCity} from "./saveChecks";
import {seatActive} from "./government";
import {isFlagDesign} from "./heraldry";
import {surveyFoundSite,surveyCanonicalRegion,canonicalCorridorCandidates,surveyAggregateCorridor,validAggregateCorridor,type CertifiedAggregateCorridor} from "./canonRegionSurvey";
import {finishedStreets} from "./neighborDistrict";
import {VERIFIED_MAPPED_AGGREGATE_PROOFS,availableMappedAggregateProof,type ApprovedMappedAggregateCorridor} from "./aggregateMappedProof";
import {foundingPreview,validateFound} from "./worldSeed";
import {createResourceGame,initialResourceWorld,independentCopy,packResourceGame,restoreResourceGame,resourceGameView,rebaseResourceView,syncLocalWorld,resourceTownRead,resourceTownSummary,advanceResourceTo,advanceResourceStep,acceptResourceSurvey,type ResourceRuntime} from "./resourceRuntime";
import {resourceMarketRead,quoteResourceOrder,dispatchResourceOrder,recallResourceOrder,type ResourceMarketRuntime} from "./resourceMarketRuntime";
import type {Region} from "./region";
import type {Pace} from "./clock";
import {resettleShelterJobs} from "./people";
import {rec} from "./itemLedger";
import {forkResourceTown} from "./resourceDraft";
import {resourceShelters,physicalStyle} from "./resourceStyle";
import {resourceSupplyRead,requisitionTownIssue} from "./resourceIssue";
import {displayStock} from "./resourceLocal";
import {finishResourceConstruction} from "./resourceAdmin";
import {stageResourceCommand,resourceBagRead,resourceWorkRead,resourceTechRead,type ResourceDirectCommand} from "./resourceCommands";

type Reply={ok:true}|{ok:false;reason:string};
type LegacyStage={ok:true;view:SaveV4;result:Extract<CmdOutcome,{ok:true}>}|{ok:false;reason:string};
export type ResourceLoader={kind:"missing"|"legacy";legacy:boolean}|{kind:"invalid"|"future";raw:unknown}|{kind:"loaded";view:SaveV4};
const failed=(reason:string)=>({ok:false,reason} as const);
export class ResourceController {
  private game:ResourceRuntime|null=null;
  private virgin:ResourceRuntime["world"]|null=null;
  private legacy=false;
  private revision=0;
  private atlasRevision=0;
  private checkpoint=false;
  constructor(private readonly session:ResourceSession,
    private readonly surveySite:typeof surveyFoundSite=surveyFoundSite,
    private readonly surveyRegion:typeof surveyCanonicalRegion=surveyCanonicalRegion,
    private readonly surveyAggregate:typeof surveyAggregateCorridor=surveyAggregateCorridor) {}
  researchContext(){
    const t=this.game?.player;
    return t ? { streakDays:t.economy.eraStreak.days, multiplier:bookResearchMultiplier(t) } : undefined;
  }
  revisions(){return {revision:this.revision,atlasRevision:this.atlasRevision};}
  consumeCheckpoint():boolean {const due=this.checkpoint;this.checkpoint=false;return due;}
  private initial(){return this.virgin??=initialResourceWorld(true);}
  private update(next:ResourceRuntime,changed=true){
    if(changed)this.revision++;
    this.game=next;return resourceGameView(next);
  }
  rebase(view:SaveV4){
    if(!this.game)throw Error("No settlement");
    return rebaseResourceView(this.game,view);
  }
  async load(now:number):Promise<ResourceLoader>{
    this.game=null;this.checkpoint=false;const loaded=await this.session.load();
    if(loaded.kind==="missing"||loaded.kind==="legacy"){this.legacy=loaded.kind==="legacy";return {kind:loaded.kind,legacy:this.legacy};}
    if(loaded.kind!=="loaded")return {kind:loaded.kind,raw:loaded.raw};
    const r=restoreResourceGame(loaded.save,now);
    if(!r||Object.keys(r.world.factions).length)return {kind:"invalid",raw:loaded.save};
    return {kind:"loaded",view:this.update(r)};
  }
  async found(req:Extract<ResourceRequest,{kind:"found"}>,weather:(city:City)=>Promise<WeatherState>):Promise<{reply:Reply;view?:SaveV4}>{
    if(this.game||req.confirmed!==true)return {reply:failed("already-founded")};
    if(req.request?.flag!==undefined&&!isFlagDesign(req.request.flag))return {reply:failed("bad-request")};
    const city=parseCity({name:req.request?.name,lng:req.request?.lngLat?.[0],lat:req.request?.lngLat?.[1],foundedAt:req.now,...(req.request?.flag!==undefined&&{flag:req.request.flag})});
    if(!city)return {reply:failed("bad-request")};
    if(typeof req.request.cultureId!=="string"||req.request.factionId!==undefined)return {reply:failed("bad-request")};
    const p=foundingPreview(this.initial(),req.request.cultureId,[city.lng,city.lat]);
    if(!p.allowed)return {reply:failed(p.reason)};
    // Independently verify the exact location; never trust a site's frontend projection.
    const survey=await this.surveySite([city.lng,city.lat]);
    const checked=validateFound(this.initial(),req.request.cultureId,[city.lng,city.lat],survey);
    if(!checked.allowed)return {reply:failed(checked.reason)};
    const created=createResourceGame(req.request,req.now,survey,await weather(city));
    if(!created.ok)return {reply:created};
    try{await this.session.start(packResourceGame(created.runtime),req.confirmed);}
    catch{return {reply:failed("save-failed")};}
    return {reply:{ok:true},view:this.update(created.runtime)};
  }
  async continueArchive(req:Extract<ResourceRequest,{kind:"continueArchive"}>):Promise<{reply:Reply;view?:SaveV4}>{
    if(this.game||req.confirmed!==true||!this.legacy)return {reply:failed("access")};
    try{
      let raw=await this.session.exportLegacy();
      if(typeof raw==="string"){
        const encoded=raw;try{raw=JSON.parse(encoded);}catch{
          try{const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
            raw=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
          }catch{return {reply:failed("archive-incompatible")};}
        }
      }
      const copy=independentCopy(raw),r=copy&&restoreResourceGame(copy,req.now);
      if(!copy||!r)return {reply:failed("archive-incompatible")};
      await this.session.start(copy,true);
      return {reply:{ok:true},view:this.update(r)};
    }catch{return {reply:failed("save-failed")};}
  }
  async reset(confirmed:boolean){await this.session.reset(confirmed);this.game=null;this.virgin=null;}
  geometry(view:SaveV4, free=false):SaveV4 {
    const current=this.game!,base=this.rebase(view);
    if(!free&&base.home.households===current.home.households)return view;
    const player=forkResourceTown(base.player);
    const town=import.meta.env.DEV&&free?finishResourceConstruction(base.home,player):base.home;
    const home=resourceShelters(player,current.home,town,base.world.settlements[player.settlementId]);
    const next=syncLocalWorld({...base,home,player});return this.update(next);
  }
  // The domain has constructed a plain V5 record. Imported saves still use start/load
  // and external callers still take ResourceSession.put's defensive clone path.
  private checkpointSave(save:ReturnType<typeof packResourceGame>):Promise<void>{
    if(V5_CAPTURE_CHECKPOINTS&&this.session.putLive){sealCheckpointGeometry(save);return this.session.putLive(save);}
    return this.session.put(save);
  }
  async persist(view:SaveV4):Promise<void>{
    // Passive geometry enrichments and periodic checkpoints use the same V5
    // slot; pack a candidate synchronously before the ordered storage write.
    const candidate=syncLocalWorld(this.rebase(view));this.game=candidate;
    await this.checkpointSave(packResourceGame(candidate));
  }
  advance(view:SaveV4,now:number,pace:Pace,free=false):SaveV4{
    const base=this.rebase(view),next=advanceResourceTo(base,now,pace,free);
    const before=base.world.shipments,after=next.world.shipments;
    if(base.world.money!==next.world.money||base.world.day!==next.world.day||Object.keys(before).length!==Object.keys(after).length||
      Object.values(before).some(j=>!after[j.id]||after[j.id].status!==j.status||after[j.id].recalling!==j.recalling))this.checkpoint=true;
    return this.update(next,next.home.gameMinutes!==base.home.gameMinutes);
  }
  survey(view:SaveV4):Promise<Region>{
    const r=this.rebase(view);
    const details=Object.keys(r.details).length?{towns:r.details,expansions:r.detailExpansions}:undefined;
    return this.surveyRegion(r.world,r.city,r.home,r.region,details);
  }
  needsDetailFrontier():boolean{
    const r=this.game;if(!r)return false;
    return Object.entries(r.details).some(([ref,d])=>{
      const prior=r.detailExpansions?.[ref];
      return !prior||prior.surveyedStreets!==finishedStreets(d.town);
    });
  }
  private missingOfficial(r:ResourceRuntime):ApprovedMappedAggregateCorridor|undefined{
    if((r.officialMappedCorridors?.length??0)>=128)return;
    return VERIFIED_MAPPED_AGGREGATE_PROOFS.find(p=>!r.officialMappedCorridors?.some(v=>v.id===p.id)&&availableMappedAggregateProof(r.world,p));
  }
  corridorDue(view:SaveV4):boolean{
    const r=this.rebase(view);
    return !!this.missingOfficial(r)||(r.aggregateCorridors?.length??0)<128&&(r.lastCorridorDay===undefined||r.world.day-r.lastCorridorDay>=7);
  }
  async probeCorridor(view:SaveV4):Promise<{day:number;next:number;proof?:CertifiedAggregateCorridor;official?:ApprovedMappedAggregateCorridor}>{
    const r=this.rebase(view),official=this.missingOfficial(r);
    // Historical existing-road evidence is already surveyed and pinned. Register
    // it through the same durable transaction, before expensive ordinary probes.
    if(official)return {day:r.world.day,next:r.corridorCursor??0,official};
    const all=canonicalCorridorCandidates(r.world).filter(c=>!r.aggregateCorridors?.some(p=>p.id===c.id));
    const i=all.length?(r.corridorCursor??0)%all.length:0,c=all[i];
    return {day:r.world.day,next:i+1,...(c&&{proof:await this.surveyAggregate(r.world,c.a,c.b)})};
  }
  async acceptCorridor(view:SaveV4,r:{day:number;next:number;proof?:CertifiedAggregateCorridor;official?:ApprovedMappedAggregateCorridor}):Promise<SaveV4>{
    const base=this.rebase(view),proof=r.proof,old=base.aggregateCorridors??[];
    const accepted=!!proof&&validAggregateCorridor(base.world,proof)&&!old.some(p=>p.id===proof.id);
    const official=r.official,previous=base.officialMappedCorridors??[];
    const registered=!!official&&previous.length<128&&availableMappedAggregateProof(base.world,official)&&!previous.some(p=>p.id===official.id);
    // Keep official-only geometry out of Region and the 3D/foot-route renderer.
    const candidate={...base,corridorCursor:r.next,lastCorridorDay:r.day,aggregateCorridors:accepted?[...old,proof!]:old,
      ...(registered&&{officialMappedCorridors:[...previous,official!]})};
    await this.checkpointSave(packResourceGame(candidate));return this.update(candidate,accepted||registered);
  }
  async acceptSurvey(view:SaveV4,result:Region):Promise<SaveV4>{
    const base=this.rebase(view),candidate=acceptResourceSurvey(base,result);
    const changed=candidate.world!==base.world||JSON.stringify(candidate.region?.links)!==JSON.stringify(base.region?.links)||
      JSON.stringify(candidate.region?.homeAccess)!==JSON.stringify(base.region?.homeAccess);
    await this.checkpointSave(packResourceGame(candidate));return this.update(candidate,changed);
  }
  private stage(base:ResourceRuntime,cmd:Cmd|ResourceDirectCommand,fpEnabled=false,free=false):{ok:true;runtime:ResourceRuntime;result:Extract<CmdOutcome,{ok:true}>}|{ok:false;reason:string}{
    let advanced=base;
    const style=physicalStyle(base.player,base.home,base.world.settlements[base.player.settlementId]);
    const staged=stageResourceCommand(base.player,base.home,cmd,{...style,firstPersonEnabled:fpEnabled,roadHouses:base.roadHouses,
      stepSleep:(resource,town)=>{
        advanced=advanceResourceStep({...advanced,player:resource,home:town},0,true,free);
        return {resources:advanced.player,sim:advanced.home};
      }});
    let result:CmdOutcome,player:ResourceRuntime["player"];
    if(staged.handled){
      if(!staged.ok)return staged;
      result=staged;player=staged.resources;
    }else{
      result=applyCmd(base.home,cmd as Cmd,base.roadHouses,fpEnabled);
      if(!result.ok)return result;
      if(JSON.stringify(result.sim.stock)!==JSON.stringify(base.home.stock)||result.sim.inventory!==undefined||Object.keys(result.sim.stores).length)return failed("legacy-resource-write");
      player=forkResourceTown(base.player);
    }
    const completed=import.meta.env.DEV&&(free||cmd.type==="admin"&&cmd.op?.k==="finish")?finishResourceConstruction(result.sim,player):result.sim;
    const home=resourceShelters(player,base.home,resettleShelterJobs(completed),advanced.world.settlements[player.settlementId]);
    const region=result.sim.region&&result.sim.region!==base.home.region?result.sim.region:advanced.region;
    const runtime=syncLocalWorld({...advanced,home,player,...(region&&{region}),...(result.roads&&{roadHouses:result.roadHouses})});
    return {ok:true,runtime,result};
  }
  async legacyCommand(view:SaveV4,cmd:Cmd,fpEnabled=false,free=false):Promise<LegacyStage>{
    const base=this.rebase(view);
    if(!rec(cmd)||typeof cmd.type!=="string")return failed("bad-request");
    if(cmd.type==="setCityIdentity"){
      if(!seatActive(base.home.buildings)||cmd.flag!==undefined&&!isFlagDesign(cmd.flag))return failed("unavailable");
      const city=parseCity({...base.city,name:cmd.name,...(cmd.flag!==undefined&&{flag:cmd.flag})});
      if(!city)return failed("bad-request");
      const next={...base,city};
      try{await this.checkpointSave(packResourceGame(next));}catch{return failed("save-failed");}
      return {ok:true,view:this.update(next),result:{ok:true,sim:next.home}};
    }
    const staged=this.stage(base,cmd,fpEnabled,free);
    if(!staged.ok)return staged;
    try{await this.checkpointSave(packResourceGame(staged.runtime));}catch{return failed("save-failed");}
    return {ok:true,view:this.update(staged.runtime),result:staged.result};
  }
  async request(req:ResourceRequest,view:SaveV4|null):Promise<{data:unknown;view?:SaveV4}>{
    if(!rec(req)||typeof req.kind!=="string")throw Error("Invalid resource request");
    if(req.kind==="preview"){
      const w=this.game?.world??this.initial(),cultureId=req.cultureId??"";
      const p=foundingPreview(w,cultureId,req.lngLat);
      if(!p.allowed)return {data:p};
      return {data:validateFound(w,cultureId,req.lngLat,await this.surveySite(req.lngLat))};
    }
    if(["territories","atlas","diplomacy","offer","decide"].includes(req.kind))return {data:failed("unsupported-resource-command")};
    if(req.kind==="legacyArchive")return {data:await this.session.exportLegacy()};
    if(!this.game||!view)return {data:failed("no-settlement")};
    const r=this.rebase(view);
    if(req.kind==="town")return {data:resourceTownRead(r)};
    if(req.kind==="summary")return {data:resourceTownSummary(r)};
    if(req.kind==="market")return {data:resourceMarketRead(r,req.partnerId)};
    if(req.kind==="quote")return {data:quoteResourceOrder(r,req.order)};
    if(req.kind==="supply")return {data:resourceSupplyRead(r.player,r.home,r.world)};
    if(req.kind==="requisition"){
      const staged=requisitionTownIssue(r.player,r.home,r.world,req.itemId,req.q,req.sequence);
      if(!staged.ok)return {data:staged};
      const next={...r,player:staged.resource,world:staged.world,home:{...r.home,stock:displayStock(staged.resource,r.home)}};
      // Publish neither stock nor funds if the validated candidate fails durable storage.
      try{await this.checkpointSave(packResourceGame(next));}catch{return {data:failed("save-failed")};}
      return {data:{ok:true},view:this.update(next)};
    }
    if(req.kind==="bag")return {data:resourceBagRead(r.player,r.home,req.id)};
    if(req.kind==="workplace")return {data:resourceWorkRead(r.player,r.home,req.id)};
    if(req.kind==="technology")return {data:resourceTechRead(r.player,r.home)};
    const direct:ResourceDirectCommand|undefined=req.kind==="gear"?{type:"resourceGear",op:req.op}:req.kind==="setWork"?{type:"resourceWork",id:req.id,recipeId:req.recipeId,quality:req.quality,mode:req.mode}:req.kind==="research"?{type:"resourceResearch",id:req.id}:undefined;
    if(direct){
      const staged=this.stage(r,direct);if(!staged.ok)return {data:staged};
      try{await this.checkpointSave(packResourceGame(staged.runtime));}catch{return {data:failed("save-failed")};}
      return {data:{ok:true},view:this.update(staged.runtime)};
    }
    let market:ReturnType<typeof dispatchResourceOrder>|undefined;
    if(req.kind==="dispatch")market=dispatchResourceOrder(r,req.order,req.expected);
    else if(req.kind==="recall")market=recallResourceOrder(r,req.id);
    if(market){
      if(!market.ok)return {data:market};
      const next={...r,...market.runtime} satisfies ResourceRuntime;
      try{await this.checkpointSave(packResourceGame(next));}catch{return {data:failed("save-failed")};}
      return {data:{ok:true},view:this.update(next)};
    }
    return {data:failed("unsupported-resource-command")};
  }
}
