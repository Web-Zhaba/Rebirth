import type { AnimalSculpt } from "./animalSculpt";
import { rgb } from "./modelGeometry";

const fur = rgb("#765338"), belly = rgb("#62432f"), face = rgb("#79563c");
const muzzle = rgb("#a78159"), chin = rgb("#87654b"), nose = rgb("#302b28"), ears = rgb("#50392c");
const sole = rgb("#544032"), claw = rgb("#84735f"), eye = rgb("#211f1d");

// Eurasian brown bear: full hindquarters, a shallow saddle, pronounced muscular
// withers, and a head carried below them. One skin from rump to muzzle avoids a
// collar or an intersection line where the bear's thick neck meets its head.
export function brownBear(p: AnimalSculpt, gait: number, swing: number): void {
  const hide = [
    [-.994,0,.70,.10,.135], [-.91,0,.72,.28,.34], [-.69,0,.75,.405,.42],
    [-.40,0,.76,.445,.40], [-.10,0,.77,.42,.415], [.16,0,.825,.44,.49],
    [.32,0,.855,.425,.505], [.47,0,.85,.39,.455], [.61,0,.865,.312,.35],
    [.72,0,.892,.249,.268], [.855,0,.915,.239,.226], [.975,0,.892,.207,.19],
    [1.052,0,.86,.166,.133], [1.137,0,.832,.146,.099], [1.225,0,.832,.121,.078],
    [1.285,0,.841,.082,.054],
  ] as const;
  const top = hide.map(([u])=>u<.72?fur:u<1.052?face:muzzle);
  const underside = hide.map(([u])=>u<1.052?belly:chin);
  p.loft(hide,fur,belly,12,top,underside);
  p.loft([[1.224,0,.858,.085,.044],[1.256,0,.87,.104,.049],
    [1.294,0,.869,.088,.043],[1.307,0,.863,.053,.027]],nose,nose,8);

  for (const s of [-1,1]) {
    // Rounded pinna with a shallow dark face and a rim that catches the light.
    const v=s*.177;
    p.loft([[.661,v,1.083,.038,.058],[.696,v+s*.012,1.109,.078,.099],
      [.737,v+s*.020,1.123,.081,.099],[.770,v+s*.023,1.124,.068,.084],
      [.783,v+s*.023,1.125,.049,.060],[.784,v+s*.023,1.125,.038,.048]],
      face,face,8,[face,face,face,face,ears,ears]);
    p.ball([.978,s*.186,.962],[.028,.025,.026],eye);

    for (const front of [false,true]) {
      // Bears walk on the entire foot. Forearms are almost straight; the
      // rear leg has a full thigh, hock and a substantially longer heel.
      const u=front?.35:-.63, v=s*(front?.268:.253);
      const step=gait*s*(front?.165:.19), toe=u+step;
      const hair=front?belly:fur, lift=Math.max(0,s*swing)*(front?.097:.114);
      p.leg([
        [toe+.038,v,.006+lift,front?.169:.196,.106],[toe+.042,v,.040+lift,front?.176:.202,.114],
        [toe+.027,v,.090+lift*.92,front?.152:.175,.106],
        [toe-(front?.006:.067),v,(front?.161:.175)+lift*.78,front?.115:.117,.096],
        [u+step*.60-(front?.018:.086),v,(front?.32:.28)+lift*.53,front?.107:.110,front?.099:.102],
        [u+step*.22-(front?.05:.01),v,(front?.52:.46)+lift*.20,front?.133:.158,front?.117:.132],
        [u+(front?-.02:.035),v*.95,front?.72:.64,front?.172:.185,front?.14:.150],
        [u,v*.76,front?.91:.79,front?.170:.193,front?.135:.145],
      ],hair,8,[sole,sole,sole,hair,hair,hair,hair,hair]);
      if (front) for (const t of [-1,0,1]) {
        const tip=toe+.199-Math.abs(t)*.018, lateral=v+t*.045;
        p.tube([[tip-.024,lateral,.039+lift],[tip+.024,lateral,.024+lift],[tip+.034,lateral,.010+lift]],
          [.010,.006,0],claw,4);
      }
    }
  }
  p.ball([-.979,0,.718],[.067,.063,.061],fur);
}
