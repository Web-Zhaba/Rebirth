import { rgb, type P3 } from "./modelGeometry";
import { felid } from "./animalFelids";
import type { AnimalSculpt } from "./animalSculpt";

type Kind = "wolf" | "fox" | "arcticFox" | "lion" | "jaguar" | "snowLeopard";

interface Anatomy {
  length: number; height: number; breadth: number; coat: string; belly: string; paws: string;
  tail: number; bush: number;
}
const anatomy: Record<"wolf" | "fox" | "arcticFox", Anatomy> = {
  wolf:        { length: 1.23, height: .83, breadth: .36, coat: "#777873", belly: "#c5bca8", paws: "#625d56", tail: .58, bush: .09 },
  fox:         { length: .81,  height: .46, breadth: .27, coat: "#c1622b", belly: "#e9deca", paws: "#3d302a", tail: .56, bush: .108 },
  arcticFox:   { length: .69,  height: .32, breadth: .25, coat: "#dddcd5", belly: "#f4f1e8", paws: "#c2c2bf", tail: .46, bush: .10 },
};
const ink = rgb("#302b28");
type Ring = [number, number, number, number, number];

export function carnivore(p: AnimalSculpt, species: Kind, gait: number, swing: number): void {
  if(species==="lion"||species==="jaguar"||species==="snowLeopard") return felid(p,species,gait,swing);
  const {length:L,height:H,breadth:W,coat:base,belly:pale,paws:feet,tail:T,bush:B}=anatomy[species];
  const coat=rgb(base), belly=rgb(pale), paw=rgb(feet);
  const wolf=species==="wolf", fox=species==="fox", polar=species==="arcticFox";
  const u=(x:number)=>L*x, v=(x:number)=>W*x, z=(x:number)=>H*x;
  const row=(x:number,h:number,w:number,r:number):Ring=>[u(x),0,z(h),v(w),z(r)];
  // Different shoulder and rump heights, a tucked waist, and continuous neck/chest.
  const body:Ring[] = [
    row(-.53,.70,.21,.13),row(-.40,.73,.45,.21),row(-.14,.72,.31,.16),
    row(.12,.70,.35,.22),row(.34,.72,.48,.28),row(.47,.80,.36,.24),row(.57,polar?.88:1,.25,.17),
  ];
  p.loft(body,coat,belly,8);


  const sh=polar?.97:1.04;
  // Long, tapered canine muzzle.
  const head:Ring[]=[
    row(.49,sh-.08,.21,.15),row(.58,sh,.38,.20),row(.70,sh+.005,.32,.17),
    row(.78,sh-.060,.21,.10),row(wolf?.94:.96,sh-.12,.12,.064),
  ];
  p.loft(head,coat,belly,8);
  const muzzleX=wolf?.945:.965, muzzleH=sh-.125;
  p.ball([u(muzzleX),0,z(muzzleH)],[u(.027),v(.105),z(.047)],ink);
  for(const s of [-1,1]) {
    const sign=s;
    const eyeX= .735, eyeV=.29;
    p.ball([u(eyeX),sign*v(eyeV),z(sh+.055)],[u(.023),v(.036),z(.024)],ink);
    {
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
      const stride=gait*sign*end*.135;
      const lift=Math.max(0,swing*sign*end)*.16;
      const hip=front?.34:-.38, ank=hip+stride-(front?.035:.055);
      // Long front legs and a distinct flexed rear thigh/hock; the support pair stays planted while the other clears the ground.
      p.leg([
        [u(ank+.045),sign*v(.35),z(.008+lift),u(.066),v(.12)],
        [u(ank+.021),sign*v(.35),z(.105+lift*.94),u(.058),v(.108)],
        [u(ank),sign*v(.34),z(.23+lift*.72),u(.035),v(.073)],
        [u(hip+stride*.45+(front?.006:-.13)),sign*v(.33),z(.40+lift*.34),u(front?.055:.073),v(front?.103:.125)],
        [u(hip+(front?0:.035)),sign*v(.33),z(.59),u(front?.088:.155),v(front?.14:.18)],
        [u(hip),sign*v(.28),z(.75),u(front?.13:.16),v(.16)],
      ],coat,6,[paw,paw,fox?paw:coat,coat,coat,coat]);
    }
  }
  // The bushy tail narrows to a contrasting tip on fox and wolf.
  const start:P3=[u(-.46),0,z(.70)];
  {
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
