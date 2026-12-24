import {householdAccount,tradeAccount,transfer,own,type MarketWorld} from "./marketDomain";
export interface AccountView {id:string;owner:string;kind:"treasury"|"settlement_trade"|"grouped_households"|"escrow";balanceMinor:number}
// A bounded view on the actual ledger: no duplicate copy of the world's currency and no per-person wallets.
export function accountView(w:MarketWorld,townId:string):AccountView[] {
 const town=own(w.settlements,townId);if(!town)return [];
 const f=town.ownerId?own(w.factions,town.ownerId):undefined,trade=tradeAccount(townId),households=householdAccount(townId);
 const rows:AccountView[]=[{id:trade,owner:townId,kind:"settlement_trade",balanceMinor:own(w.money.balances,trade)??0},
  {id:households,owner:townId,kind:"grouped_households",balanceMinor:own(w.money.balances,households)??0}];
 if(f)rows.push({id:f.treasuryAccountId,owner:f.id,kind:"treasury",balanceMinor:w.money.balances[f.treasuryAccountId]});
 for(const [id,e] of Object.entries(w.money.escrow))if(e.payer===trade)rows.push({id,owner:townId,kind:"escrow",balanceMinor:e.minor});
 return rows;
}
// Called by a verified local payroll action, not an unconditional daily issue. Open a zero balance lazily.
export function payHouseholds(w:MarketWorld,townId:string,minor:number,seq:number):MarketWorld|null{
 if(!own(w.settlements,townId))return null;
 const acct=householdAccount(townId),source=tradeAccount(townId);
 const staged=own(w.money.balances,acct)===undefined?{...w,money:{...w.money,balances:{...w.money.balances,[acct]:0}}}:w;
 return transfer(staged,source,acct,minor,"wages",seq);
}
