import { STOCK_KEYS } from "./goods";
import { offers } from "./neighborEconomy";
import { lotFront } from "./people";
import { MAX_BARTERS, type BarterReceipt, type Neighbor, type Region } from "./region";
import { Ledger } from "./storage";
import { availablePartnerMarkets, TRADE, TRADE_EPS, tradeRate, type TradeGood, type TradeSwap } from "./trade";
import { neighborReach } from "./tradeRoutes";
import type { SimState } from "./types";
import type { Reach } from "./regionalHaul";

type Booking={busy:(a:string,b:string)=>boolean;incoming:(id:string,g:TradeGood)=>number;
  dispatch:(r:BarterReceipt,marketA:number,marketB:number)=>boolean};
type Town = Neighbor & {local:SimState; economy:NonNullable<Neighbor["economy"]>};
type Gate = ReturnType<typeof availablePartnerMarkets>[number];
const cmp = (a:string,b:string) => a < b ? -1 : a > b ? 1 : 0;
const physical = (n:Neighbor):n is Town => !!n.local && !!n.economy;

function update(n:Town, ledger:Ledger):Town {
  return {...n, local:{...n.local,stock:ledger.stock,stores:ledger.stores}, economy:{...n.economy,stock:ledger.stock}};
}

// Stage both withdrawals and deposits in private ledgers. Commit the two towns together,
// only after both warehouses confirmed the quantities. The region has no inventory of its own.
function exchange(a:Town,b:Town,ga:Gate,gb:Gate,road:Reach,booking?:Booking) {
  const A=new Ledger(a.local), B=new Ledger(b.local);
  const x=offers(a,{...a.economy,stock:A.stock}), y=offers(b,{...b.economy,stock:B.stock});
  const factor=1+(ga.metres+road.haulMetres+gb.metres)/10_000;
  let best:{give:TradeGood;get:TradeGood;gave:number;got:number;costA:number;costB:number}|undefined;
  for (const give of STOCK_KEYS) {
    if (x.sells[give]<=TRADE_EPS || y.buys[give]<=TRADE_EPS) continue;
    for (const get of STOCK_KEYS) {
      if (give===get || y.sells[get]<=TRADE_EPS || x.buys[get]<=TRADE_EPS) continue;
      const rate=tradeRate({give,get}), perA=TRADE.value[give]*factor, perB=rate*TRADE.value[get]*factor;
      const gave=Math.min(x.sells[give],y.buys[give]-(booking?.incoming(b.id,give)??0),y.sells[get]/rate,(x.buys[get]-(booking?.incoming(a.id,get)??0))/rate,
        B.roomFor(give),A.roomFor(get)/rate,ga.points/perA,gb.points/perB);
      const got=gave*rate, costA=gave*perA, costB=gave*perB;
      if (gave>TRADE_EPS && got>TRADE_EPS && (!best || costA>best.costA+TRADE_EPS)) best={give,get,gave,got,costA,costB};
    }
  }
  if (!best) return;
  const {give,get,gave,got,costA,costB}=best;
  const pa=lotFront(a.local.buildings[ga.market]), pb=lotFront(b.local.buildings[gb.market]);
  if (A.take(give,gave,pa).taken+TRADE_EPS<gave || B.take(get,got,pb).taken+TRADE_EPS<got ||
      !booking && (A.put(get,got,pa).stored+TRADE_EPS<got || B.put(give,gave,pb).stored+TRADE_EPS<gave)) return;
  const receipt:BarterReceipt={from:a.id,to:b.id,give,get,gave,got,metres:ga.metres+road.metres+gb.metres};
  if(booking && !booking.dispatch(receipt,ga.market,gb.market))return;
  ga.points=Math.max(0,ga.points-costA); gb.points=Math.max(0,gb.points-costB);
  return {a:update(a,A),b:update(b,B),receipt};
}

// One bounded quote pass at midnight; only the booking path commits real in-transit cargo. Shorter routes get the
// first bid; alternating the offer side avoids granting the same town the margin every day.
export function clearNeighborBarter(region:Region,day:number,player:readonly TradeSwap[]=[],booking?:Booking):Region {
  if (region.barter?.day===day) return region;
  const noMarket = () => region.barter ? {...region,barter:{day,receipts:[]}} : region;
  if (!region.origin || !region.links?.length) return noMarket();
  const towns=new Map(region.neighbors.filter(physical).map(n=>[n.id,n]));
  if (towns.size<2) return noMarket();
  const used=new Map<string,number>();
  for (const tx of player) if (tx.partnerId) used.set(tx.partnerId,(used.get(tx.partnerId)??0)+tx.gave*TRADE.value[tx.give]);
  const gates=new Map([...towns].map(([id,n])=>[id,availablePartnerMarkets(n.local,used.get(id)??0)]));
  const ids=[...towns.keys()].filter(id=>gates.get(id)!.length).sort(cmp);
  const pairs:{a:string;b:string;road:Reach}[]=[];
  if (ids.length>1) {
    const routes=neighborReach(region);
    for(let i=0;i<ids.length-1;i++){
      const reach=routes(ids[i]);
      for(let j=i+1;j<ids.length;j++){
        const road=reach.get(ids[j]);
        if (road && road.metres>0) pairs.push({a:ids[i],b:ids[j],road});
      }
    }
  }
  pairs.sort((p,q)=>p.road.haulMetres-q.road.haulMetres || cmp(p.a,q.a) || cmp(p.b,q.b));
  const receipts:BarterReceipt[]=[];
  for(const {a,b,road} of pairs){
    const [from,to]=day%2?[a,b]:[b,a];
    const ga=gates.get(from)!.find(g=>g.points>TRADE_EPS),gb=gates.get(to)!.find(g=>g.points>TRADE_EPS);
    if (!ga || !gb || booking?.busy(from,to)) continue;
    const swap=exchange(towns.get(from)!,towns.get(to)!,ga,gb,road,booking);
    if (!swap) continue;
    towns.set(from,swap.a);towns.set(to,swap.b);receipts.push(swap.receipt);
    if (receipts.length===MAX_BARTERS) break;
  }
  return {...region,neighbors:receipts.length ? region.neighbors.map(n=>towns.get(n.id)??n) : region.neighbors,barter:{day,receipts:booking?[]:receipts}};
}
