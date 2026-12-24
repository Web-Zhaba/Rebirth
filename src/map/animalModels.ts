import { Mesh, rgb, cylinder, type RGB, type P3 } from "./modelGeometry";
import type { AnimalKind } from "../world/wildlifeCatalog";

type Form = [length: number, width: number, back: number, leg: number, neck: number, muzzle: number, tail: number, ear: number, coat: string, light: string];
const FORMS: Record<AnimalKind, Form> = {
  deer: [1.32,.42,1.12,.65,1.40,.28,.16,.17,"#9d5e36","#ead0a2"],
  wolf: [1.23,.36,.83,.43,.94,.33,.62,.18,"#686f76","#c6bca9"],
  moose: [1.95,.68,1.84,1.02,1.98,.49,.18,.23,"#523a2c","#a58c73"],
  bear: [1.64,.77,1.17,.43,1.12,.31,.16,.12,"#66422d","#aa8058"],
  reindeer: [1.55,.56,1.31,.72,1.55,.33,.22,.17,"#857463","#e0d9c9"],
  arcticFox: [.69,.25,.32,.13,.36,.16,.48,.075,"#dbdbd8","#f3efe8"],
  hare: [.51,.25,.34,.12,.43,.095,.10,.26,"#9b7959","#e6d9bb"],
  fox: [.81,.27,.46,.22,.54,.22,.57,.15,"#c15823","#ede0c3"],
  ibex: [1.17,.45,.91,.49,1.08,.22,.17,.12,"#917453","#cbb596"],
  snowLeopard: [1.20,.47,.66,.28,.68,.19,1.02,.08,"#b2ac9b","#eee6d4"],
  gazelle: [1.06,.31,.84,.50,1.04,.18,.26,.16,"#be8e58","#ece1ca"],
  lion: [1.55,.58,.98,.46,.99,.25,.88,.12,"#bd8a4d","#e5c193"],
  tapir: [1.46,.63,.94,.32,.92,.35,.08,.14,"#554d4b","#a9a092"],
  jaguar: [1.33,.47,.73,.32,.76,.23,.79,.095,"#bd823c","#eed0a0"],
  capybara: [1.03,.44,.60,.21,.64,.20,.02,.065,"#886548","#b49a7e"],
  crocodile: [1.63,.57,.35,.13,.24,.71,1.27,.018,"#586245","#a3a580"],
};

// A bevelled low-poly volume with closed ends; the local long axis is +u.
function form(mesh: Mesh, x: number, y: number, z: number, rx: number, ry: number, rz: number, coat: RGB, pale: RGB) {
  const ring = (u: number, scale: number) => Array.from({length: 6}, (_, i): P3 => {
    const a = i * Math.PI / 3;
    return [x + u * rx, y + Math.sin(a) * ry * scale, z + Math.cos(a) * rz * scale];
  });
  const a = ring(-.64,.65), b = ring(-.23,1), c = ring(.42,.91), d = ring(.75,.57);
  const surface = (left: P3[], right: P3[]) => {
    for (let i=0;i<6;i++) {
      const j = (i+1)%6;
      const color = i === 2 || i === 3 ? pale : coat;
      const norm: P3 = [0, left[i][1] + left[j][1] - 2*y, left[i][2] + left[j][2] - 2*z];
      mesh.flat(left[i], right[i], right[j], color, undefined, norm);
      mesh.flat(left[i], right[j], left[j], color, undefined, norm);
    }
  };
  surface(a,b); surface(b,c); surface(c,d);
  for (let i=1;i<5;i++) { mesh.flat(a[0],a[i],a[i+1],coat,undefined,[-1,0,0]); mesh.flat(d[0],d[i+1],d[i],coat,undefined,[1,0,0]); }
}

export function buildAnimalModel(species: AnimalKind, x = 0, y = 0, z = 0, bearing = 90, movement = 0) {
  const [l,w,h,leg,n,mu,t,e,co,li] = FORMS[species];
  const a = bearing * Math.PI / 180;
  const mesh = new Mesh({cx:x,cy:y,ux:Math.sin(a),uy:Math.cos(a),len:l,wid:w});
  const coat = rgb(co), light = rgb(li), dark = rgb("#322926"), ivory = rgb("#cdb891");
  const part = (u:number,v:number,t0:number,rx:number,ry:number,rz:number,c=coat,p=light) => form(mesh,u,v,z+t0,rx,ry,rz,c,p);
  const limb = (from:P3,to:P3,r:number,c=coat) => cylinder(mesh,[from[0],from[1],z+from[2]],[to[0],to[1],z+to[2]],r,c,c,5);
  const reptile = species === "crocodile";
  const bodyTop = h - (h-leg)*.42;
  part(0,0,bodyTop,l*.65,w*.52,(h-leg)*.48);
  const neck = Math.abs(n-bodyTop);
  limb([l*.31,0,bodyTop],[l*.50,0,n],w*(neck>.35?.32:.43));
  const head = l*.53, jaw = reptile ? .045 : mu*.48;
  part(head,0,n,mu*.96,w*(reptile?.37:.36),jaw);
  part(head+mu*.69,0,n-jaw*.40,mu*.68,w*(reptile?.36:.23),jaw*.52,coat,light);
  if (!reptile) part(head+mu*1.08,0,n-jaw*.31,mu*.17,w*.19,jaw*.24,dark,dark);
  for (const side of [-1,1]) {
    const v = side*w*.34;
    part(head+mu*.15,v,n+jaw*.27,.035,.021,.027,dark,dark);
    if (!reptile) {
      limb([head-mu*.41,v,n+jaw*.48],[head-mu*.62,v+side*e*.49,n+e],e*.28,coat);
      limb([head-mu*.43,v+side*e*.21,n+jaw*.7],[head-mu*.60,v+side*e*.45,n+e*.93],e*.14,light);
    }
    for (const end of [-1,1]) {
      const u = end*l*.33;
      const knee = u - end*l*.065 + movement*side*end*l*.11;
      const toe = u + movement*side*end*l*.23;
      const foot = v*(reptile?1.85:1.04);
      limb([u,v,leg+(h-leg)*.52],[knee,foot,leg*.51],w*.145);
      limb([knee,foot,leg*.51],[toe,foot,.045],w*.099,coat);
      part(toe+.03,foot,.055,w*.21,w*.13,.057,reptile?coat:dark,reptile?coat:dark);
    }
    if (species==="deer" || species==="moose" || species==="reindeer" || species==="ibex" || species==="gazelle") {
      const antlers = species==="deer" || species==="moose" || species==="reindeer";
      const r = species==="moose"?.21:species==="ibex"?.06:.031;
      const rise = species==="moose"?.36:species==="ibex"?.49:species==="gazelle"?.30:.38;
      const root:P3=[head-mu*.36,v*.67,n+jaw*.69], mid:P3=[root[0]-.12,v+side*rise*.29,n+rise*.70], tip:P3=[root[0]-(species==="ibex"?.39:.24),v+side*rise*.62,n+rise];
      limb(root,mid,r,ivory); limb(mid,tip,r*.68,ivory);
      if (antlers) for (let i=0;i<3;i++) {
        const [u,v,h] = i === 0 ? mid : tip;
        limb([u,v,h],[u+(i-1)*.15,v+side*i*.039,h+.15+i*.045],r*.23,ivory);
      }
    }
  }
  if (t > .045) {
    const start:P3 = [-l*.43,0,bodyTop], bend:P3 = [-l*.52-t*.55,w*.14,bodyTop+(reptile?-.10:-t*.28)];
    const tip:P3 = [-l*.52-t,w*.38,reptile?.073:Math.max(.15,bodyTop-t*.53)];
    const radius = reptile?w*.33:species==="fox" || species==="arcticFox"?w*.30:w*.14;
    limb(start,bend,radius);
    limb(bend,tip,radius*.58,species==="fox"?light:coat);
    if(species==="lion") part(tip[0],tip[1],tip[2],.103,.076,.067,dark,dark);
  }
  if (species==="lion") part(head-mu*.32,0,n-.09,l*.23,w*.51,w*.72,rgb("#80502f"),rgb("#a57546"));
  if (species==="jaguar" || species==="snowLeopard") for (let i=0;i<11;i++) {
    const q=(i+1)*2.399, u=(i%5-2)*l*.126;
    const ring = w*(.45-Math.abs(u)*.035);
    part(u,Math.sin(q)*ring,bodyTop+Math.cos(q)*(h-leg)*.409,.049,.024,.044,dark,dark);
  }
  if (reptile) for (let i=0;i<8;i++) {
    const u = l*.40-i*l*.168;
    part(u,0,h-(i>4?(i-4)*.03:0),.115,.10,.065,dark,coat);
  }
  return mesh.m;
}
