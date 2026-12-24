import type {SupplyChoice} from "./resourcePort";
export function requisitionOrder(row:SupplyChoice|undefined,text:string){
 if(!row?.available||!/^\d+$/.test(text.trim()))return null;
 const q=Number(text.trim());
 if(!Number.isSafeInteger(q)||q<=0||q>row.maxQty||!Number.isSafeInteger(row.sequence)||row.sequence<0||
  !Number.isSafeInteger(q*row.priceMinor))return null;
 return {itemId:row.itemId,q,sequence:row.sequence};
}
