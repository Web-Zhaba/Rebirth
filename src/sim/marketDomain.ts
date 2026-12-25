import type { Batch, BatchKey, ItemLedgerState, OwnerCapacity } from "./itemTypes";
import { cleanId, uint } from "./itemLedger";
import { STARTING_FUND_MINOR, WORLD_CURRENCY, type WorldState, type Shipment, type MoneyLedger } from "./worldTypes";

export const tradeAccount = (settlementId:string) => settlementId + "/trade";
export const householdAccount=(id:string)=>id+"/households";
export const marketStore = (settlementId:string) => settlementId + "/store/market";
export type TreatyKind = "trade"|"transit"|"nonaggression"|"association"|"accession"|"secession";
export interface TreatyTerms {kind:TreatyKind;from:string;to:string;town?:string;autonomy:number;contributionBps:number}
export interface Treaty extends TreatyTerms {id:string;createdDay:number;reviewDay:number;status:"offered"|"accepted"|"refused"|"expired";cause:"tradeGain"|"selfRule"|"neutralTransit"|"peace";score:number}
export interface Dispute {town:string;claimant:string;owner:string;start:number;end:number;support:number;status:"talks"|"settled"|"withdrawn"}
export interface IndustryAsset {plots:number;fieldCrew:number;joiners:number;carts:number}
export function initialIndustry(pop:number,role:"capital"|"supplies"|"workshop"|"independent"|"local"):IndustryAsset {
 const p=role==="supplies"?1.5:role==="workshop"?.57:role==="independent"?.78:.87;
 const plots=Math.ceil(pop*p);
 return {plots,fieldCrew:Math.ceil(pop*(role==="supplies"?.18:.12)),joiners:role==="workshop"?Math.ceil(pop*.02):0,carts:Math.max(1,Math.ceil(pop/250))};
}
export interface MarketBook {
 version:1;endowed?:true;turnover:Record<string,{net:number;streak:number}>;assets:Record<string,IndustryAsset>;workCarry:Record<string,number>;supply:number;funded:string|null;serial:number;lastDay:number;
 sequences:Record<string,number>;ratios:Record<string,number>;relations:Record<string,number>;
 treaties:Record<string,Treaty>;disputes:Record<string,Dispute>;lastOffer:Record<string,number>;
}
export type Route = {kind:"road";path:[number,number][];fromMarket:number;toMarket:number;metres:number}|{kind:"network";edgeIds:string[];metres:number};
export interface TradeShipment extends Shipment {
 returnCargo:Batch[];route:Route;duration:number;travelled:number;recalling:boolean;
 goodsMinor:number;feeMinor:number;feeAccount:string;fromAccount:string;toAccount:string;seq:number
}
export interface MarketWorld extends WorldState {market:MarketBook;shipments:Record<string,TradeShipment>}
export interface LocalMarket {settlementId:string;ledger:ItemLedgerState}
export interface Port {
 open:boolean; demand:(key:BatchKey)=>number; // unfilled actual demand, after other firm inbound
 communalOwners:readonly string[]; capacity:OwnerCapacity;
 carts:number; // TOTAL physically available working carts, including those currently booked by shipments
}
export interface MarketContext {
 world:MarketWorld; locals:Record<string,LocalMarket>; ports:Readonly<Record<string,Port>>;
 route:(from:string,to:string,previous?:Route)=>Route|undefined;
}
export interface TradeLine extends BatchKey {q:number}
export interface TradeOrder {from:string;to:string;seq:number;offer:TradeLine;payment:{mode:"money"}|{mode:"barter";offer:TradeLine}}
export const own=<T>(d:Readonly<Record<string,T>>,k:string):T|undefined=>Object.hasOwn(d,k)?d[k]:undefined;
const pair=(a:string,b:string)=>a<b?a+"|"+b:b+"|"+a;
export const relationKey=pair;

export function moneySupply(m:MoneyLedger):number {
 let total=0; for(const n of [...Object.values(m.balances),...Object.values(m.escrow).map(x=>x.minor)]) {
   if(!uint(n)||!uint(total+=n))throw new RangeError("Invalid money supply");
 } return total;
}
// Constitution runs once BEFORE founding. Empty wallets can be opened later, never replenished on load.
export function prepareMarketWorld(w:WorldState,relations:readonly {a:string;b:string;kind:"trade"|"dispute"}[]=[]):MarketWorld {
 if("market" in w)throw new Error("Market already initialized");
 if(w.playerSettlementId||Object.keys(w.money.balances).length||Object.keys(w.money.escrow).length||Object.keys(w.shipments).length)throw new Error("Expected uninitialized world");
 const balances:Record<string,number>={},initial:Record<string,number>={},factions={...w.factions};
 for(const f of Object.values(w.factions)){if(!cleanId(f.treasuryAccountId)||Object.hasOwn(balances,f.treasuryAccountId))throw new Error("Treasury ID");balances[f.treasuryAccountId]=STARTING_FUND_MINOR;
  // Initial institutional preferences (08). They do not attach traits to culture or residents.
  const key=f.canonId.split(".").at(-1)!,outward=["masonry","atlas","pacific","north","swahili","two_coasts","steppe","niger"],reserve=["jade","nile","veche","lakes","gardens","hills","monsoon"];
  factions[f.id]={...f,institutions:[...new Set([...f.institutions,"council","treasury"])],doctrine:{trade:outward.includes(key)?80:reserve.includes(key)?45:60,reserve:reserve.includes(key)?80:55,claims:key==="straits"?70:15,...f.doctrine}};}
 for(const n of Object.values(w.settlements)){
   if(!cleanId(n.id)||!uint(n.population)||Object.hasOwn(balances,tradeAccount(n.id)))throw new Error("Invalid settlement");
   balances[tradeAccount(n.id)] = n.population*80;
 }
 const treaties:Record<string,Treaty>={};let serial=0;
 for(const {a,b,kind} of relations){if(a===b||!own(w.factions,a)||!own(w.factions,b))throw new Error("Invalid relation");initial[pair(a,b)]=kind==="trade"?40:-25;
  if(kind==="trade"){const id="treaty."+(++serial);treaties[id]={id,from:a,to:b,kind:"trade",autonomy:100,contributionBps:0,createdDay:0,reviewDay:365,status:"accepted",cause:"tradeGain",score:40};}}
 const money:MoneyLedger={currency:WORLD_CURRENCY,balances,escrow:{}};
 return {...w,factions,money,shipments:{},market:{version:1,turnover:{},assets:{},workCarry:{},supply:moneySupply(money),funded:null,serial,lastDay:w.day,sequences:{},ratios:{},relations:initial,treaties,disputes:{},lastOffer:{}}};
}
// Call only with C's successful, staged geography. If this fails, publish NEITHER stage.
export function commitCharter(before:MarketWorld,geography:WorldState):MarketWorld|null {
 const id=geography.playerSettlementId,n=own(geography.settlements,id);
 if(before.market.funded||before.playerSettlementId||own(before.settlements,id)||!n||n.mode!=="localRef"||geography.money!==before.money)return null;
 const target=tradeAccount(id);
 // A neutral campaign has no sponsor. Its initial purse is a single explicit endowment.
 if(n.ownerId===null&&Object.keys(before.factions).length===0){
   if(!cleanId(id)||own(before.money.balances,target)!==undefined||!uint(before.market.supply+STARTING_FUND_MINOR))return null;
   return {...geography,shipments:before.shipments,money:{...before.money,balances:{...before.money.balances,[target]:STARTING_FUND_MINOR,[householdAccount(id)]:0}},market:{...before.market,funded:id,supply:before.market.supply+STARTING_FUND_MINOR}};
 }
 const acct=n.ownerId?own(before.factions,n.ownerId)?.treasuryAccountId:undefined;
 if(!acct||!cleanId(id)||own(before.money.balances,target)!==undefined)return null;
 const reserve=own(before.money.balances,acct);
 if(!uint(reserve)||reserve<STARTING_FUND_MINOR)return null;
 return {...geography,shipments:before.shipments,money:{...before.money,balances:{...before.money.balances,[acct]:reserve-STARTING_FUND_MINOR,[target]:STARTING_FUND_MINOR}},market:{...before.market,funded:id}};
}
export function transfer(w:MarketWorld,from:string,to:string,amount:number,reason:"contribution"|"service"|"wages",seq:number):MarketWorld|null {
 const a=own(w.money.balances,from),b=own(w.money.balances,to),key=from+"/"+reason;
 if(!["contribution","service","wages"].includes(reason)||!uint(seq)||seq!==1+(own(w.market.sequences,key)??0)||!uint(amount)||!amount||from===to||!uint(a)||!uint(b)||a<amount||!uint(b+amount))return null;
 return {...w,money:{...w.money,balances:{...w.money.balances,[from]:a-amount,[to]:b+amount}},market:{...w.market,sequences:{...w.market.sequences,[key]:seq}}};
}
