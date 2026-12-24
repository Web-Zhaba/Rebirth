import {it,expect} from "vitest";
import {caravanRow,etaText} from "./caravanLedgerModel";
import type {Caravan} from "../sim/caravanTypes";
const c:Caravan={id:"a",from:"$home",to:"b",give:"logs",get:"tools",gave:2,got:1,departed:10,started:10,
 fromMarket:1,toMarket:2,path:[[0,0],[600,0]],metres:600,speed:12,progress:.2,status:"outbound",returning:false};
it("shows game-time ETA, omits it while waiting, restricts recall to player's outgoing shipments",()=>{
 expect(caravanRow(c,20)).toMatchObject({at:.4,eta:30,recall:true});
 expect(caravanRow({...c,returning:true,status:"returning"},15)).toMatchObject({at:.1,eta:5,recall:false});
 expect(caravanRow({...c,from:"q",status:"blocked"},20)).toMatchObject({eta:null,recall:false,at:.2});
 expect(caravanRow({...c,status:"unloading",progress:1},29)).toMatchObject({eta:null,moving:false,at:1,recall:true});
 expect(etaText(64)).toContain("4");expect(etaText(60)).not.toContain(" 0 ");
});