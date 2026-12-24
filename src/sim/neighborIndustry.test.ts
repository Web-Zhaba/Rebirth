import {it,expect} from "vitest";
import {advanceNeighborTick,buildNeighborLocal} from "./neighborLocal";
import {startNeighborEconomy} from "./neighborEconomy";
import {atOutcrop,rockSurvey} from "./neighborIndustry";
import {canFundQuarry} from "../buildings/neighborStrategy";
import {RULES} from "../buildings/rules";
import {withStock} from "./storage";
import type {Neighbor} from "./region";
import type {SimState} from "./types";
import {parseSave} from "./save";
const n:Neighbor={id:"stone-town",name:["Stone","Stone"],lat:56,lng:42,population:86,form:"monarchy"};n.economy=startNeighborEconomy(n,"timber");
export const site=async(x:number,y:number)=>({land:Math.hypot(x,y)>180?"rock" as const:"forest" as const,slope:2,elevation:180});
it("observes an outcrop, researches, pays for, staffs and operates a quarry, and spends the stone",async()=>{
 const initial=(await buildNeighborLocal(n,site))!;
 let s=withStock(initial,{...initial.stock,stone:2});
 expect(s.progress.techs).not.toContain("stonework");
 const checkpoints:{event:string;minute:number;stock:number}[]=[];
 const mark=(event:string)=>{if(!checkpoints.some(p=>p.event===event))checkpoints.push({event,minute:s.gameMinutes,stock:s.stock.stone});};
 let sold=0,worker=false,work=false,paid=false,minted=false,spent=false;
 for(let i=0;i<144*65;i++){
  const prev=s;s=advanceNeighborTick(s);
  if(s.progress.research.active?.techId==="stonework")mark("research");
  if(s.progress.techs.includes("stonework"))mark("unlocked");
  const q=Object.values(s.buildings).find(b=>b.template==="quarry");
  if(!q)continue;
  if(!prev.buildings[q.id]){expect(s.progress.techs).toContain("stonework");expect(atOutcrop(rockSurvey(s.zones.terrain),q.lot.cx,q.lot.cy)).toBe(true);mark("planned");}
  if(q.paid && !paid){paid=true;mark("paid");}
  if(q.state!=="active" && q.done>0)work=true;
  if(q.state==="active"){
   mark("active");worker ||=Object.values(s.residents).some(p=>p.job===q.id);
   if(s.gameMinutes%1440===1080)sold+=s.prod.yesterday[q.id]??0;
   if(s.stock.stone>2){minted=true;mark("stored");}
  }
  const yard=Object.values(s.buildings).find(b=>b.template==="stoneyard");
  if(yard?.paid){spent=true;mark("stone spent on yard");}
  if(yard?.state==="active"){mark("yard active");break;}
 }
 console.info("STONE CHAIN",JSON.stringify({checkpoints,produced:sold,stock:s.stock.stone,workers:Object.values(s.residents).filter(p=>s.buildings[p.job??-1]?.template==="quarry").length,buildings:Object.keys(s.buildings).length}));
 expect(checkpoints.map(p=>p.event)).toContain("yard active");
 expect(paid&&worker&&work&&minted&&spent).toBe(true);expect(sold).toBeGreaterThan(0);expect(Object.values(s.stores).reduce((a,v)=>a+(v.stone??0),0)).toBeCloseTo(s.stock.stone);
 const loaded=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:{...initial,region:{neighbors:[{...n,local:s}]}}},1)!;
 expect(loaded.sim.region!.neighbors[0].local!.stock.stone).toBe(s.stock.stone);
},20000);
it("does not invent rock on unexamined or entirely wooded land",async()=>{
 const initial=(await buildNeighborLocal(n,async()=>({land:"forest",slope:1,elevation:180})))!;
 let s:SimState=withStock(initial,{...initial.stock,stone:0,planks:10});
 s={...s,progress:{...s.progress,techs:[...s.progress.techs,"stonework"]}};
 for(let i=0;i<144*5;i++)s=advanceNeighborTick(s);
 expect(rockSurvey(s.zones.terrain)).toHaveLength(0);expect(Object.values(s.buildings).some(b=>b.template==="quarry")).toBe(false);
});

it("funds the quarry only when its shared construction bill is available",()=>{
 const bill=RULES.quarry.materials;expect(canFundQuarry({...bill})).toBe(true);
 expect(canFundQuarry({...bill,logs:bill.logs-0.01})).toBe(false);
 expect(canFundQuarry({...bill,planks:bill.planks-0.01})).toBe(false);
});
