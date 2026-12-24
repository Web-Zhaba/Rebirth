import {describe,it,expect} from "vitest";
import {classifySaveV5,parseSaveV5,type SaveV5Policy} from "./saveV5";
import {withResourceSessionV5} from "./saveNamespace";
import {CORE_TEST_POLICY,coreFixtureV5,TEST_OWNER,TEST_PLAYER} from "./resourceCore.fixture";
import {rec} from "./itemLedger";
import type {SaveV5} from "./worldTypes";

const peer="settlement.test.02";
function detailedFixture() {
  const s=coreFixtureV5();
  s.world.settlements[peer]={id:peer,ownerId:"faction.test",cultureId:"culture.test",lngLat:[26,50],eraId:1,population:1,mode:"localRef",localRef:peer,revision:0};
  Object.assign(s.sim,{body:{residents:{7:{id:7}}},economy:{version:1}});
  s.sim.details={[peer]:{settlementId:peer,revision:0,gameMinutes:0,body:{residents:{9:{id:9}}},economy:{version:1},
    ledger:{owners:{[peer+"/store/0"]:[{itemId:"food.grain",q:30}]},reservations:{}},
    inventory:{version:2,pages:{0:{9:{version:2,entries:[{itemId:"food.grain",q:15}]}}}}}};

  s.sim.inventory.pages={"0":{"7":{version:2,entries:[{itemId:"food.grain",q:25}]}}};
  return s;
}
describe("integrator V5 validation context",()=>{
  it("checks raw local identities against candidate world, not a previous in-memory game",()=>{
    const policy:SaveV5Policy={...CORE_TEST_POLICY,localRef:(ref,id,sim,world)=>{
      const r=ref===TEST_PLAYER?sim:rec(sim.details)&&sim.details[ref],town=rec(world.settlements)&&world.settlements[id];
      return rec(r)&&r.settlementId===id&&rec(town)&&town.localRef===ref;
    },resident:(id,sim)=>rec(sim.body)&&rec(sim.body.residents)&&Object.hasOwn(sim.body.residents,String(id)),
    owner:(owner,sim)=>owner===sim.settlementId+"/store/0",
    localExtension:(sim,world)=>rec(sim.body)&&rec(sim.body.residents)&&rec(world.settlements)&&typeof sim.settlementId==="string"&&Object.hasOwn(world.settlements,sim.settlementId),
    worldExtension:(world,sim)=>rec(world.settlements)&&rec(sim.details)};
    const good=detailedFixture();
    expect(parseSaveV5(good,policy)).toEqual(good);
    const missing=detailedFixture();
    delete missing.sim.details![peer];
    expect(parseSaveV5(missing,policy)).toBeNull();
    const forged=detailedFixture();
    forged.sim.inventory.pages["0"]["8"]=forged.sim.inventory.pages["0"]["7"];
    delete forged.sim.inventory.pages["0"]["7"];
    expect(parseSaveV5(forged,policy)).toBeNull();
    expect(classifySaveV5(forged,null,{...policy,localRef:()=>{throw Error("bad extension");}})).toEqual({kind:"invalid",raw:forged});
  });
  it("freezes each queued start/put at invocation, including a write waiting behind a blocked backend",async()=>{
    let stored:SaveV5|null=null,block=false;
    let entered!:()=>void,release!:()=>void;
    const began=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
    const storage={get:async()=>stored,put:async(s:SaveV5)=>{if(block){entered();await gate;block=false;}stored=structuredClone(s);},clear:async()=>{stored=null;}};
    const locks={request:async(_name:string,_options:unknown,run:(lock:unknown)=>Promise<unknown>)=>run({})} as unknown as Pick<LockManager,"request">;
    await withResourceSessionV5({enabled:true,locks,platform:"standalone",storage,readLegacyRaw:async()=>null,policy:CORE_TEST_POLICY},async session=>{
      expect((await session.load()).kind).toBe("missing");
      const add=coreFixtureV5();
      const start=session.start(add,true);add.city.name="later mutation";
      await start;expect((stored as SaveV5|null)?.city.name).toBe("Test");
      block=true;
      const older=coreFixtureV5();older.sim.ledger.owners[TEST_OWNER]=[{itemId:"food.grain",q:10}];
      const first=session.put(older);await began;
      const queued=coreFixtureV5();queued.sim.ledger.owners[TEST_OWNER]=[{itemId:"food.grain",q:20}];
      const second=session.put(queued);queued.sim.ledger.owners[TEST_OWNER][0].q=999;
      release();await first;await second;
      expect((await storage.get())?.sim.ledger.owners[TEST_OWNER][0].q).toBe(20);
    });
  });
});
