import { rgb, type RGB, type P3 } from "./modelGeometry";
import type { AnimalSculpt } from "./animalSculpt";

type Kind = "deer" | "moose" | "reindeer" | "ibex" | "gazelle";
// Body length, chest width, withers, belly clearance, poll height, snout length.
const SHAPE = {
  deer:     [1.32, .42, 1.12, .65, 1.42, .27],
  moose:    [1.95, .65, 1.84, 1.01, 1.88, .53],
  reindeer: [1.55, .55, 1.31, .70, 1.48, .34],
  ibex:     [1.17, .45, .91, .44, 1.08, .20],
  gazelle:  [1.06, .30, .84, .48, 1.04, .20],
} as const;
const PALETTE = {
  deer:     ["#a66a42", "#e4cc9f", "#71503a"],
  moose:    ["#49372c", "#735a45", "#a09581"],
  reindeer: ["#827469", "#c7c0ad", "#554941"],
  ibex:     ["#9c805e", "#d2be9c", "#655342"],
  gazelle:  ["#c89b64", "#efe3c6", "#624736"],
} as const;
const HOOF = rgb("#3d332c"), EYE = rgb("#29231e"), ANTLER = rgb("#c8af85"), HORN = rgb("#665748");

// A moose antler is one flat, forked palm, unlike the round branching beams
// of deer. Two fans with a narrow edge give it a solid low-poly silhouette.
function paddle(p: AnimalSculpt, u: number, v: number, z: number, s: number) {
  const outline: [number, number][] = [[.29,.21],[.38,.46],[.45,.64],[.50,.47],
    [.65,.70],[.64,.44],[.80,.55],[.74,.32],[.89,.38],[.64,.16],[.48,.10]];
  const rim = (du: number) => outline.map(([dv,dz]): P3 => [u+du-.07*dv,v+s*dv,z+dz]);
  const front = rim(.042), back = rim(-.042);
  const a: P3 = [u+.055,v+s*.52,z+.33], b: P3 = [u-.055,v+s*.52,z+.33];
  for (let i=0;i<front.length;i++) {
    // Mirror the palm and its winding together to keep both antlers outward-facing.
    const j=(i+front.length-s)%front.length;
    p.tri(a, front[i], front[j], ANTLER); p.tri(b, back[j], back[i], ANTLER);
    p.tri(front[i], back[i], back[j], ANTLER); p.tri(front[i], back[j], front[j], ANTLER);
  }
}

function antlers(p: AnimalSculpt, kind: Kind, root: P3, s: number) {
  const [u,v,z]=root;
  const at = (x:number,y:number,h:number): P3 => [u+x,v+s*y,z+h];
  if(kind === "moose") {
    p.tube([root,at(-.08,.23,.16),at(-.055,.43,.27)],[.064,.045,.052],ANTLER,6);
    paddle(p,u,v,z,s);
  } else if (kind === "ibex") {
    // Heavy swept-back scimitar horns; the hook curls downward past the skull.
    p.tube([root,at(-.03,.026,.18),at(-.13,.06,.36),at(-.31,.10,.46),at(-.49,.12,.43),at(-.61,.14,.29)],
      [.072,.066,.059,.046,.031,.004],HORN,6);
  } else if(kind === "gazelle") {
    // Narrow, paired upright lyre horns.
    p.tube([root,at(-.02,.04,.13),at(-.05,.08,.23),at(-.04,.075,.34),at(-.02,.05,.43)],
      [.032,.028,.022,.015,.003],HORN,6);
  } else {
    const r=kind === "reindeer";
    const mid=at(-.12,r?.19:.14,r?.28:.24), high=at(r?-.34:-.25,r?.39:.26,r?.53:.43);
    p.tube([root,mid,high,at(r?-.39:-.28,r?.46:.31,r?.72:.58)],
      [r?.045:.034,.029,.019,.004],ANTLER,5);
    p.tube([at(-.045,.06,.12),at(.10,.09,r?.31:.25),at(.16,.12,r?.41:.33)], [.026,.018,.004],ANTLER,5);
    p.tube([mid,at(-.055,r?.29:.22,r?.53:.41)], [.021,.004],ANTLER,5);
    p.tube([high,at(r?-.11:-.09,r?.43:.30,r?.68:.55)], [.016,.003],ANTLER,5);
    if(r) p.tube([at(.055,.078,.22),at(.17,.18,.31),at(.21,.22,.46)], [.019,.014,.003],ANTLER,5);
  }
}

export function ungulate(p: AnimalSculpt, species: Kind, gait: number, airborne: number): void {
  const [l,w,h,leg,poll,mu]=SHAPE[species];
  const [coat,belly,trim] = PALETTE[species].map(rgb) as [RGB, RGB, RGB];
  const moose=species === "moose", caribou=species === "reindeer", goat=species === "ibex", gazelle=species === "gazelle";
  const depth=h-leg, center=leg+depth*.51;
  // Haunch, hollow flank, deeper rib cage and high withers. Moose have
  // particularly high shoulders; gazelles have a narrow, tucked-up waist.
  p.loft([
    [-l*.50,0,center+.025,w*.24,depth*.29],
    [-l*.36,0,center,w*.48,depth*.48],
    [-l*.10,0,center+depth*.07,w*(gazelle?.36:.44),depth*.42],
    [l*.21,0,center,w*.52,depth*.49],
    [l*.39,0,center+depth*.08,w*.43,depth*(moose?.59:.46)],
    [l*.48,0,center+depth*.12,w*.29,depth*.35],
  ],coat,belly,8);
  // Neck flowing into the withers, rather than a straight pole; reindeer
  // have a pale, thick ruff, whereas the gazelle's neck stays very slender.
  const neckR=w*(moose?.44:caribou?.46:goat?.32:.27), headR=w*(moose?.33:caribou?.30:.30);
  const headU=l*.59, neckCoat=caribou?belly:coat;
  p.loft([
    [l*.27,0,center+depth*.13,w*.35,depth*.36],
    [l*.41,0,center+depth*.43,neckR,depth*.45],
    [l*.51,0,poll-depth*.22,neckR*.76,depth*.29],
    [headU,0,poll-depth*.13,headR*.8,depth*.17],
  ],neckCoat,caribou?trim:belly,8);
  const headZ=poll-depth*.075, snoutZ=headZ-(moose?.17:depth*.14), snoutR=headR*(moose?.95:.53);
  p.loft([
    [headU-mu*.35,0,headZ,headR*.68,depth*.13],
    [headU,0,headZ,headR,depth*.21],
    [headU+mu*.38,0,headZ-depth*.06,headR*.82,depth*.16],
    [headU+mu*.83,0,snoutZ,snoutR,depth*(moose?.17:.09)],
    [headU+mu,0,snoutZ-depth*.02,snoutR*.72,depth*.08],
  ],coat,belly,8);
  p.ball([headU+mu*.97,0,snoutZ],[mu*.13,snoutR*.82,depth*.07],moose?trim:EYE);
  if(moose || goat) {
    // Hanging dewlap (moose) or short beard (ibex).
    p.tube([[headU+mu*.04,0,headZ-depth*.14],[headU-mu*.04,0,headZ-depth*.34],[headU-mu*.10,0,headZ-depth*(moose?.55:.47)]],
      [headR*.48,headR*.28,.007],trim,5);
  }
  for(const s of [-1,1]) {
    const eyeU=headU+mu*.12, eyeZ=headZ+depth*.064;
    p.ball([eyeU,s*headR*.96,eyeZ],[.022, .013, .020],EYE);
    // Flattened leaf-shaped ears flare out sideways, left and right.
    const ear=w*(moose?.39:goat?.31:.49), earU=headU-mu*.28;
    p.tube([[earU,s*headR*.68,headZ+depth*.06],[earU-ear*.37,s*(headR+ear*.38),headZ+ear*.40],
      [earU-ear*.61,s*(headR+ear*.77),headZ+ear*.73]], [ear*.24,ear*.23,.004],coat,5);
    antlers(p,species,[headU-mu*.15,s*headR*.61,headZ+depth*.17],s);
    for (const end of [-1,1]) {
      const u=end*l*.34, v=s*w*.33, swing=gait*s*end*l*.12;
      const foot=u+swing, knee=u+(end<0?.075:-.022)*l+swing*.44;
      const lift=Math.max(0,airborne*s*end)*leg*.23;
      const hoofW=w*(moose?.135:caribou?.145:goat?.12:.115);
      // Tapered muscles, articulated hocks, thin shin, and broad cloven-hoof profile.
      p.leg([[foot+w*.025,v,lift,hoofW*1.12,hoofW],[foot,v,leg*.085+lift,hoofW*.76,hoofW*.8]],HOOF,5);
      p.leg([[foot,v,leg*.075+lift,hoofW*.67,hoofW*.66],
        [foot-(end<0?.045:.017)*l,v,leg*.26+lift*.75,hoofW*.63,hoofW*.68],
        [knee,v,leg*.55+lift*.36,hoofW*.9,hoofW*.83],
        [u-(end<0?.02:.01)*l,v,leg*.85,w*.13,w*.12],
        [u,v,leg+depth*.26,w*(end<0?.30:.22),w*.19]],moose?trim:coat,6);
    }
  }
  // Pale rump and short tail (goat holds its tail up; gazelle's hangs down).
  const tailR=w*(moose?.08:caribou?.145:.11);
  if(!moose && !goat) p.ball([-l*.46,0,center+depth*.05],[l*.06,w*.37,depth*.31],belly);
  p.tube([[-l*.48,0,center+depth*.21],[-l*.54,0,center+depth*(goat?.49:0)],
    [-l*(goat?.60:.555),0,center+depth*(goat?.70:moose?-.10:gazelle?-.46:-.24)]],
    [tailR,tailR*.70,.004],gazelle?trim:coat,5);
}
