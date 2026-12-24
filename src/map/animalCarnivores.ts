import { rgb, type RGB, type P3 } from "./modelGeometry";
import type { AnimalSculpt } from "./animalSculpt";

type Kind = "wolf" | "fox" | "arcticFox" | "lion" | "jaguar" | "snowLeopard";

interface Anatomy {
  length: number; height: number; breadth: number; coat: string; belly: string; paws: string;
  tail: number; bush: number;
}
const anatomy: Record<Kind, Anatomy> = {
  wolf:        { length: 1.23, height: .83, breadth: .36, coat: "#777873", belly: "#c5bca8", paws: "#625d56", tail: .58, bush: .09 },
  fox:         { length: .81,  height: .46, breadth: .27, coat: "#c1622b", belly: "#e9deca", paws: "#3d302a", tail: .56, bush: .108 },
  arcticFox:   { length: .69,  height: .32, breadth: .25, coat: "#dddcd5", belly: "#f4f1e8", paws: "#c2c2bf", tail: .46, bush: .10 },
  lion:        { length: 1.55, height: .98, breadth: .58, coat: "#be8b51", belly: "#e8c99e", paws: "#b88149", tail: .83, bush: .037 },
  jaguar:      { length: 1.33, height: .73, breadth: .47, coat: "#bf8848", belly: "#f0d7b1", paws: "#bd8548", tail: .69, bush: .055 },
  snowLeopard: { length: 1.20, height: .66, breadth: .47, coat: "#bcb8ae", belly: "#f1ede2", paws: "#a9a69e", tail: 1.03, bush: .105 },
};
const ink = rgb("#302b28");
type Ring = [number, number, number, number, number];

// Sample an actual flat facet of the eight-sided torso mesh rather than gluing spheres onto the coat.
function coatMarks(p: AnimalSculpt, rows: Ring[], snow: boolean) {
  const edge = rgb(snow ? "#635e59" : "#4d382b");
  const center = rgb(snow ? "#96928a" : "#9b6937");
  for (const side of [-1, 1]) for (let i=1;i<rows.length-2;i++) {
    for(let band=0;band<3;band++) {
      const rowA=rows[i], rowB=rows[i+1];
      // The three bands straddle the visible flank. Keep every mark inside a single facet.
      const a = (band-1)*Math.PI/4, b = a+Math.PI/4;
      const at = (u:number, v:number):P3 => {
        const vertex=(row:Ring,q:number):P3=>[
          row[0], row[1]+side*Math.cos(q)*row[3], row[2]+Math.sin(q)*row[4]
        ];
        const x=vertex(rowA,a), y=vertex(rowA,b), z=vertex(rowB,a), w=vertex(rowB,b);
        // The helper triangulates each panel on its a/b diagonal. Mirror that
        // diagonal on the far side, so spots follow the mesh rather than float.
        let weights:number[];
        if(side===1) weights=u+v<=1?[1-u-v,v,u,0]:[0,1-u,1-v,u+v-1];
        else weights=u<=v?[1-v,v-u,0,u]:[1-u,0,u-v,v];
        const q=[x,y,z,w];
        const out=q[0].map((_,k)=>q.reduce((n,r,j)=>n+r[k]*weights[j],0)) as P3;
        out[1]+=side*(Math.cos(a)*(1-v)+Math.cos(b)*v)*.010;
        out[2]+=(Math.sin(a)*(1-v)+Math.sin(b)*v)*.007;
        return out;
      };
      const u=.42+((i+band)%2)*.13, v=.38+((i+band+1)%2)*.14;
      const outline:P3[]=[];
      const inner:P3[]=[];
      for(let j=0;j<5;j++) {
        const q=j*2*Math.PI/5;
        outline.push(at(u+Math.cos(q)*.23,v+Math.sin(q)*.25));
        inner.push(at(u+Math.cos(q)*.10,v+Math.sin(q)*.11));
      }
      const t=(x:P3,y:P3,z:P3,color:RGB)=>side===1?p.tri(x,z,y,color):p.tri(x,y,z,color);
      for(let j=0;j<5;j++) {
        const k=(j+1)%5;
        t(outline[j],outline[k],inner[k],edge);
        t(outline[j],inner[k],inner[j],edge);
        t(inner[j],inner[k],at(u,v),center);
      }
    }
  }
}

export function carnivore(p: AnimalSculpt, species: Kind, gait: number, swing: number): void {
  const {length:L,height:H,breadth:W,coat:base,belly:pale,paws:feet,tail:T,bush:B}=anatomy[species];
  const coat=rgb(base), belly=rgb(pale), paw=rgb(feet);
  const cat=species==="lion"||species==="jaguar"||species==="snowLeopard";
  const wolf=species==="wolf", fox=species==="fox", polar=species==="arcticFox", lion=species==="lion";
  const snow=species==="snowLeopard";
  const u=(x:number)=>L*x, v=(x:number)=>W*x, z=(x:number)=>H*x;
  const row=(x:number,h:number,w:number,r:number):Ring=>[u(x),0,z(h),v(w),z(r)];
  // Different shoulder and rump heights, a tucked waist (canids), and continuous neck/chest.
  const body:Ring[] = cat ? [
    row(-.54,.70,.23,.14),row(-.41,.71,.46,.23),row(-.16,.71,.39,.19),
    row(.09,.70,.37,.22),row(.33,.72,.47,.28),row(.49,.76,.35,.22),row(.58,.78,.19,.12),
  ] : [
    row(-.53,.70,.21,.13),row(-.40,.73,.45,.21),row(-.14,.72,.31,.16),
    row(.12,.70,.35,.22),row(.34,.72,.48,.28),row(.47,.80,.36,.24),row(.57,polar?.88:1,.25,.17),
  ];
  p.loft(body,coat,belly,8);
  if(species==="jaguar"||snow) coatMarks(p,body,snow);

  const sh=cat?.91:polar?.97:1.04;
  // Canids have a long tapered muzzle; cats have a broad skull, shorter snout and prominent cheeks.
  const head:Ring[]=cat?[
    row(.47,sh,.22,.11),row(.58,sh,.42,.225),row(.74,sh-.012,.40,.20),
    row(.84,sh-.075,.26,.115),row(.90,sh-.09,.20,.09),
  ]:[
    row(.49,sh-.08,.21,.15),row(.58,sh,.38,.20),row(.70,sh+.005,.32,.17),
    row(.78,sh-.060,.21,.10),row(wolf?.94:.96,sh-.12,.12,.064),
  ];
  p.loft(head,coat,belly,8);
  if(lion) {
    // Separate mane drapes down the neck and shoulders, leaving the face exposed.
    p.loft([
      row(.20,.73,.27,.12),row(.30,.81,.56,.27),row(.46,.79,.59,.38),
      row(.57,.84,.52,.33),row(.65,.94,.39,.22),row(.69,.94,.26,.13)
    ],rgb("#805130"),rgb("#9b693e"),8);
    // Rebuild visible facial cheeks in front of the hairline (no oversized sphere around the head).
    p.loft([row(.61,.92,.32,.15),row(.75,.92,.37,.175),row(.84,.84,.26,.12),row(.90,.82,.22,.085)],coat,belly,8);
  }
  const muzzleX=cat?.897:wolf?.945:.965, muzzleH=sh-(cat?.08:.125);
  p.ball([u(muzzleX),0,z(muzzleH)],[u(.027),v(cat?.18:.105),z(.047)],ink);
  for(const s of [-1,1]) {
    const sign=s;
    const eyeX=cat?.752:.735, eyeV=cat?.355:.29;
    p.ball([u(eyeX),sign*v(eyeV),z(sh+.055)],[u(.023),v(.036),z(.024)],ink);
    if(cat) {
      // Small rounded ears; the mane naturally hides their roots on a lion.
      p.leg([
        [u(.605),sign*v(.26),z(sh+.12),u(.069),v(.12)],
        [u(.596),sign*v(.32),z(sh+.215),u(.065),v(.111)],
        [u(.600),sign*v(.33),z(sh+.27),u(.038),v(.065)],
      ],lion?rgb("#986535"):coat,6);
      const innerA:P3=[u(.661),sign*v(.27),z(sh+.155)], innerB:P3=[u(.65),sign*v(.37),z(sh+.17)], innerC:P3=[u(.632),sign*v(.33),z(sh+.244)];
      p.tri(innerA,sign===1?innerB:innerC,sign===1?innerC:innerB,ink);
    } else {
      const e=fox?.43:polar?.23:.27;
      // Angular, forward-facing ears with light interiors; arctic foxes have short rounded tips.
      p.leg([
        [u(.59),sign*v(.22),z(sh+.11),u(.079),v(.15)],
        [u(.56),sign*v(.29),z(sh+.21),u(.068),v(.12)],
        [u(.555),sign*v(.33),z(sh+e),u(polar?.041:.013),v(polar?.064:.023)],
      ],fox?rgb("#8c462d"):coat,6);
      const innerA:P3=[u(.649),sign*v(.115),z(sh+.13)], innerB:P3=[u(.637),sign*v(.345),z(sh+.19)], innerC:P3=[u(.573),sign*v(.32),z(sh+e-.025)];
      p.tri(innerA,sign===1?innerB:innerC,sign===1?innerC:innerB,fox?rgb("#9b7164"):belly);
    }
    for(const end of [-1,1]) {
      const front=end===1;
      const stride=gait*sign*end*(cat?.10:.135);
      const lift=Math.max(0,swing*sign*end)*.16;
      const hip=front?.34:-.38, ank=hip+stride-(front?.035:.055);
      // Long front legs and a distinct flexed rear thigh/hock; the support pair stays planted while the other clears the ground.
      p.leg([
        [u(ank+.045),sign*v(.35),z(.008+lift),u(.066),v(cat?.15:.12)],
        [u(ank+.021),sign*v(.35),z(.105+lift*.94),u(.058),v(cat?.137:.108)],
        [u(ank),sign*v(.34),z(.23+lift*.72),u(.035),v(.073)],
        [u(hip+stride*.45+(front?.006:-.13)),sign*v(.33),z(.40+lift*.34),u(front?.055:.073),v(front?.103:.125)],
        [u(hip+(front?0:.035)),sign*v(.33),z(.59),u(front?.088:.155),v(front?.14:.18)],
        [u(hip),sign*v(.28),z(.75),u(front?.13:.16),v(.16)],
      ],coat,6,[paw,paw,fox?paw:coat,coat,coat,coat]);
    }
  }
  // Each species' tail has its own mass distribution; snow leopard's long heavy balancing tail curls.
  const start:P3=[u(-.46),0,z(.70)];
  if(cat){
    const mid:P3=[u(-.59)-T*.38,v(.30),z(snow?.56:.35)];
    const bend:P3=[u(-.54)-T*.73,v(.68),z(snow?.38:.22)];
    const tip:P3=[u(-.47)-T*.81,v(1.05),z(snow?.55:.39)];
    p.tube([start,mid,bend,tip],[B*.92,B,B*.83,B*.45],coat,6);
    if(lion)p.ball(tip,[.075,.060,.073],rgb("#6b432c"));
    if(snow) {
      // Broad dark fur rings on the curled tail.
      for (const t of [.38,.64]) {
        const c:P3=mid.map((x,i)=>x+(bend[i]-x)*t) as P3;
        const d:P3=mid.map((x,i)=>x+(bend[i]-x)*(t+.13)) as P3;
        p.tube([c,d],[B*(1-.17*t)+.004,B*(1-.17*(t+.13))+.004],rgb("#77736d"),6);
      }
    }
  } else {
    const end:P3=[u(-.49)-T*.95,v(.42),z(polar?.58:fox?.30:.23)];
    const near:P3=[u(-.53)-T*.27,v(.12),z(.58)];
    const far:P3=[u(-.50)-T*.70,v(.28),z(fox?.36:.28)];
    p.tube([start,near,far,end],[B*.50,B,B*.73,B*.085],coat,8);
    if(fox||wolf) {
      const t=.69;
      const tip:P3=far.map((x,i)=>x+(end[i]-x)*t) as P3;
      p.tube([tip,end],[B*.30,B*.087],fox?belly:rgb("#4c4a47"),8);
    }
  }
}
