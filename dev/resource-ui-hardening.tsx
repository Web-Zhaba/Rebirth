// Isolated DOM test of real components and actual market calculations. No user DB or game Worker is loaded.
import {render} from "preact";
import {signal} from "@preact/signals";
import "../src/style.css";
import "../src/ui/market.css";
import "../src/ui/resourceExperience.css";
import "../src/ui/layout.css";
import {ResourceMarket} from "../src/ui/ResourceMarket";
import {ResourceEra} from "../src/ui/ResourceInspectors";
import {openPanel,rightPanel,closePanel} from "../src/ui/panels";
import type {ResourcePort,Order,Quote} from "../src/ui/resourcePort";
import {CANON_FACTIONS,CANON_NODES,INITIAL_RELATIONS} from "../src/sim/worldCanon";
import {makeWorld,worldSummary} from "../src/sim/worldSeed";
import {prepareMarketWorld,tradeAccount} from "../src/sim/marketDomain";
import {equipInitialMarkets} from "../src/sim/worldEconomy";
import {aggregatePorts} from "../src/sim/marketRuntime";
import {networkTradeRoute} from "../src/sim/worldMarketRoutes";
import {quoteOrder,dispatchOrder,nextOrderSequence} from "../src/sim/shipmentLedger";
import {ITEM_REGISTRY} from "../src/sim/goods";
import {resourceTechRead} from "../src/sim/resourceCommandWork";
import {foundResourceEconomy} from "../src/sim/resourceTown";
import {emptyGrowth} from "../src/sim/growth";
import {emptyRoads} from "../src/sim/roads";
import {emptyZones} from "../src/sim/zones";
import type {SimState} from "../src/sim/types";
const roles=Object.fromEntries(CANON_NODES.map(n=>[n.id,n.role])),[buyer,seller]=CANON_FACTIONS[0].nodes;
const world=equipInitialMarkets(prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),id=>roles[id]),ports=aggregatePorts(world);ports[buyer.id]={...ports[buyer.id],demand:()=>10000};
const route=(metres:number)=>networkTradeRoute([{id:"qa.link",a:seller.id,b:buyer.id,metres,open:true}]);
let ctx={world,locals:{},ports,route:route(4800)},quoteDelay=0;
const rev=signal(0),quotes:Quote[]=[],calls:{expected:Quote|null;current:Quote;accepted:boolean;order:Order}[]=[];
const asOrder=(o:Order)=>({...o,seq:nextOrderSequence(ctx.world,o.from)});
const town:SimState={...emptyGrowth(198,180),realTime:1000,gameMinutes:180,roads:emptyRoads(),zones:emptyZones()},local=foundResourceEconomy("s",town);
const techProjection=async()=>{
 const source=new URLSearchParams(location.search).get("techSource");
 if(source){const mod=await import(/* @vite-ignore */ source);return mod.resourceTechRead(local,town)}
 return resourceTechRead(local,town)
};
const port:ResourcePort={roster:[],registry:ITEM_REGISTRY,revision:rev,preview:async()=>({allowed:false,reason:"order"}),found:async()=>({ok:false,reason:"order"}),
 town:async()=>({world:worldSummary(ctx.world),treasuryMinor:0,foodDays:null,incoming:[],stock:{rows:[],truncated:false},era:1}),
 market:async(id)=>({playerId:buyer.id,partners:[{id:seller.id,name:seller.name}],available:id===seller.id?ctx.world.settlements[seller.id].batches:[],local:ctx.world.settlements[buyer.id].batches,deliveries:[],reserveMinor:Object.values(ctx.world.money.escrow).reduce((a,b)=>a+b.minor,0)}),
 quote:async(o)=>{const q=quoteOrder(ctx,asOrder(o)),delay=quoteDelay;quoteDelay=0;quotes.push(q);if(delay)await new Promise(r=>setTimeout(r,delay));return q;},
 // Adapter mirrors the agreed expected-quote boundary for this DOM test. G tests actual Worker atomicity separately.
 dispatch:async(o,expected?:Quote)=>{const current=quoteOrder(ctx,asOrder(o));const row={expected:expected??null,current,accepted:false,order:o};calls.push(row);
   if(expected&&(!current.ok||JSON.stringify(expected)!==JSON.stringify(current)))return {ok:false,reason:"quote-changed"};
   const dispatched=dispatchOrder(ctx,asOrder(o));if(!dispatched.ok)return dispatched;ctx=dispatched.ctx;row.accepted=true;rev.value++;return {ok:true}},
 technology:techProjection,research:async()=>({ok:false,reason:"order"})};
const mode=signal<"market"|"tech">("market");
function Harness(){return <><div style="pointer-events:auto;padding:16px"><button id="open-market" onClick={()=>{mode.value="market";openPanel("market")}}>Open market</button><button id="notebook-underneath">Notebook underneath</button><button id="town-navigation" aria-controls="town-panel">Town navigation</button>{rightPanel.value!=="market"&&<button id="transient-opener" onClick={()=>{mode.value="market";openPanel("market")}}>Transient Places opener</button>}<button id="open-tech" onClick={()=>{mode.value="tech";openPanel("tech")}}>Open tech</button></div>{rightPanel.value==="market"&&mode.value==="market"&&<ResourceMarket port={port}/>}{rightPanel.value==="tech"&&<div class="mk-screen" style="pointer-events:auto"><div class="mk-sheet rv-sheet"><button onClick={closePanel}>Close tech</button><ResourceEra port={port}/></div></div>}</>}
render(<Harness/>,document.getElementById("ui")!);
Object.assign(window,{qa:{tick:()=>rev.value++,changeRoute:()=>{ctx={...ctx,route:route(24000)};},delayQuote:(ms:number)=>{quoteDelay=ms},quotes,calls,partner:seller.id,stock:()=>({money:ctx.world.money.balances[tradeAccount(buyer.id)],jobs:Object.keys(ctx.world.shipments).length,reserved:Object.values(ctx.world.money.escrow).reduce((n,x)=>n+x.minor,0)})}});
