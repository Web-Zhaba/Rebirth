import type { AnimalSculpt } from "./animalSculpt";
import { rgb } from "./modelGeometry";

const black = rgb("#30251e");
const eye = rgb("#181512");

export function specialist(p: AnimalSculpt, species: "hare" | "tapir" | "capybara" | "crocodile", gait: number, swing: number): void {
  if (species === "hare") {
    const fur = rgb("#997958"), belly = rgb("#dfd1b3"), foot = rgb("#795a43");
    // A high, round rump with the chest narrowing toward a lifted head.
    p.loft([
      [-.31,0,.235,.055,.065],
      [-.24,0,.232,.119,.133],
      [-.10,0,.217,.132,.146],
      [.055,0,.203,.098,.112],
      [.16,0,.244,.065,.09],
      [.21,0,.275,.047,.061],
    ],fur,belly,8);
    p.loft([
      [.093,0,.335,.045,.054],
      [.16,0,.366,.074,.073],
      [.233,0,.35,.066,.059],
      [.29,0,.321,.042,.037],
      [.323,0,.32,.022,.023],
    ],fur,belly,8);
    p.ball([-.309,0,.213],[.056,.060,.060],belly);
    p.ball([.325,0,.326],[.016,.025,.014],black);
    for(const s of [-1,1]) {
      // A hare bounds: both long hind feet recover together, opposite the forefeet.
      const stride=gait*.061, hind=Math.max(0,-swing)*.066, fore=Math.max(0,swing)*.047;
      // Huge folded haunch, forward-facing elongated hind foot; finer forelimb.
      p.ball([-.165,s*.086,.158],[.114,.061,.116],fur);
      p.leg([
        [-.13-stride,s*.097,.012+hind,.100,.039],
        [-.16-stride,s*.098,.055+hind*.84,.086,.036],
        [-.22,s*.102,.110+hind*.40,.051,.041],
        [-.13,s*.084,.20,.054,.047],
      ],foot,6);
      p.leg([
        [.115+stride,s*.054,.008+fore,.044,.024],
        [.10+stride,s*.051,.048+fore*.80,.024,.022],
        [.102,s*.054,.12+fore*.34,.028,.021],
        [.129,s*.052,.248,.041,.035],
      ],fur,6);
      // Long ears taper in both silhouette axes, with visible dark tip and inner fur.
      const lean = s*.027;
      p.leg([
        [.144,s*.042,.395,.033,.024],
        [.115,s*.062,.47,.029,.035],
        [.077,s*.079+lean,.57,.024,.029],
        [.064,s*.085+lean,.625,.012,.018],
        [.064,s*.085+lean,.647,.003,.004],
      ],fur,6);
      p.leg([
        [.148,s*.050,.435,.008,.018],
        [.141,s*.066,.49,.008,.025],
        [.098,s*.079+lean,.565,.009,.021],
        [.077,s*.085+lean,.608,.005,.01],
      ],rgb("#bda28e"),5);
      p.ball([.208,s*.069,.373],[.017,.010,.017],eye);
      p.ball([.068,s*.085+lean,.627],[.014,.016,.019],foot);
    }
    return;
  }

  if (species === "tapir") {
    const fur=rgb("#514c46"), pale=rgb("#87766b"), hoof=rgb("#302a26");
    p.loft([
      [-.79,0,.61,.09,.13],
      [-.68,0,.61,.244,.27],
      [-.39,0,.59,.319,.342],
      [.02,0,.61,.31,.32],
      [.31,0,.65,.26,.282],
      [.48,0,.71,.18,.19],
      [.60,0,.74,.12,.125],
    ],fur,pale,8);
    // Sloping forehead and short soft proboscis, not a straight canid muzzle.
    p.loft([
      [.42,0,.79,.144,.158],
      [.55,0,.805,.15,.159],
      [.69,0,.767,.116,.13],
      [.82,0,.70,.093,.092],
      [.91,0,.636,.077,.082],
      [.94,0,.593,.058,.052],
    ],fur,pale,8);
    p.ball([.937,0,.59],[.030,.061,.038],hoof);
    p.ball([-.81,0,.595],[.052,.037,.036],fur);
    for(const s of [-1,1]) {
      p.ball([.66,s*.123,.796],[.024,.013,.024],eye);
      p.leg([
        [.478,s*.106,.887,.061,.035],
        [.46,s*.144,.974,.041,.063],
        [.446,s*.15,1.04,.014,.025],
        [.445,s*.15,1.058,.003,.007],
      ],rgb("#b1a99c"),7);
      p.ball([.496,s*.15,.981],[.021,.036,.044],fur);
      for(const end of [-1,1]) {
        const u=end*.47, step=s*end*gait*.11, v=s*.195, lift=Math.max(0,swing*s*end)*.085;
        p.leg([
          [u+step+.034,v,.009+lift,.106,.066],
          [u+step,v,.073+lift,.085,.064],
          [u+step*.65,v,.18+lift*.62,.072,.062],
          [u-end*.055+step*.15,v,.31+lift*.22,.100,.084],
          [u,v,.56,.14,.115],
        ],fur,7);
        p.loft([
          [u+step-.036,v,.034+lift,.064,.03],
          [u+step+.066,v,.037+lift,.070,.035],
          [u+step+.124,v,.028+lift,.054,.024],
        ],hoof,hoof,6);
      }
    }
    return;
  }

  if(species === "capybara") {
    const fur=rgb("#92714b"), underside=rgb("#bd9d71"), toes=rgb("#5f4933");
    // Capybaras have no long tail, a hefty pot belly and a near-rectangular head.
    p.loft([
      [-.55,0,.386,.058,.098],
      [-.45,0,.375,.182,.199],
      [-.26,0,.367,.232,.234],
      [.055,0,.363,.238,.232],
      [.265,0,.398,.178,.194],
      [.365,0,.45,.121,.133],
    ],fur,underside,8);
    p.loft([
      [.23,0,.47,.112,.127],
      [.345,0,.499,.152,.147],
      [.455,0,.486,.142,.135],
      [.56,0,.453,.115,.112],
      [.614,0,.444,.098,.090],
    ],fur,underside,8);
    p.ball([.615,0,.475],[.027,.090,.042],rgb("#6a4e37"));
    for(const s of [-1,1]) {
      p.ball([.425,s*.142,.527],[.019,.011,.018],eye);
      p.leg([
        [.316,s*.114,.574,.037,.032],
        [.300,s*.131,.623,.027,.039],
        [.298,s*.137,.655,.012,.024],
      ],toes,6);
      p.ball([.323,s*.138,.619],[.012,.025,.022],fur);
      for(const end of [-1,1]) {
        const u=end*.29,v=s*.145,step=s*end*gait*.063,lift=Math.max(0,swing*s*end)*.047;
        p.leg([
          [u+step+.036,v,.009+lift,.072,.047],
          [u+step+.017,v,.064+lift*.91,.064,.051],
          [u+step*.45,v,.122+lift*.50,.057,.046],
          [u,v,.22,.076,.062],
          [u-end*.018,v,.382,.122,.087],
        ],fur,6);
        p.ball([u+step+.067,v,.034+lift],[.057,.05,.028],toes);
      }
    }
    return;
  }

  const scales=rgb("#606d46"), underside=rgb("#aaa17a"), armor=rgb("#424b34"),
    mouth=rgb("#343b2b"), teeth=rgb("#cfca9e");
  // A single flattened body and flexible taper into the muscular tail.
  p.loft([
    [-2.03,.22+gait*.08,.042,.012,.013],
    [-1.68,.15+gait*.05,.072,.061,.046],
    [-1.36,.06+gait*.03,.111,.117,.086],
    [-.98,0,.166,.183,.127],
    [-.68,0,.196,.252,.158],
    [-.29,0,.203,.303,.164],
    [.16,0,.194,.273,.154],
    [.47,0,.213,.193,.111],
    [.71,0,.218,.153,.083],
  ],scales,underside,8);
  // Upper and lower jaws separated by a strongly visible horizontal mouth seam.
  p.loft([
    [.49,0,.231,.157,.089],
    [.70,0,.236,.181,.083],
    [.87,0,.203,.151,.062],
    [1.12,0,.188,.104,.047],
    [1.42,0,.174,.071,.032],
    [1.50,0,.174,.041,.025],
  ],scales,scales,8);
  p.loft([
    [.69,0,.13,.171,.035],
    [.91,0,.125,.129,.036],
    [1.14,0,.124,.103,.03],
    [1.44,0,.127,.067,.024],
    [1.49,0,.139,.041,.02],
  ],mouth,underside,8);
  for(const s of [-1,1]) {
    p.ball([.749,s*.112,.303],[.096,.055,.053],armor);
    p.ball([.782,s*.153,.318],[.027,.015,.022],rgb("#c2a55a"));
    p.ball([.790,s*.163,.321],[.009,.008,.018],eye);
    p.ball([1.414,s*.037,.201],[.025,.016,.012],mouth);
    for(let i=0;i<5;i++){
      const u=.91+i*.104, v=s*(.143-i*.016);
      p.tri([u-.018,v,.161],[u+.023,v,.161],[u+.007,v*1.03,.131],teeth);
    }
    for(const end of [-1,1]) {
      const u=end*.42, step=s*end*gait*.11,lift=Math.max(0,swing*s*end)*.044;
      // The limbs extend laterally from the belly instead of hanging under it.
      p.tube([[u,s*.182,.17],[u-end*.105,s*.365,.13+lift*.41],[u+step,s*.44,.054+lift]],[.082,.056,.037],scales,6);
      p.ball([u+step+.052,s*.458,.034+lift],[.085,.057,.027],armor);
      for(let toe=0;toe<3;toe++){
        const v=s*(.426+toe*.031);
        p.tube([[u+step+.076,v,.032+lift],[u+step+.15,v+s*.005,.017+lift]],[.015,.009],scales,4);
      }
    }
    // Two rows of dorsal scutes follow the taper from shoulder into tail.
    for(let i=0;i<10;i++){
      const u=.42-i*.209, w=(.14-i*.010)*s + Math.max(0, i-6)*(.026+gait*.010),
        z=[.301,.334,.340,.341,.334,.325,.302,.252,.208,.163][i];
      const a:[number,number,number]=[u-.093,w-.043,z-.024], b:[number,number,number]=[u+.082,w-.043,z-.024],
        c:[number,number,number]=[u+.082,w+.043,z-.024], d:[number,number,number]=[u-.093,w+.043,z-.024],
        tip:[number,number,number]=[u-.032,w,z+.045-i*.002];
      p.tri(a,b,tip,armor); p.tri(b,c,tip,armor); p.tri(c,d,tip,armor); p.tri(d,a,tip,armor);
    }
  }
}
