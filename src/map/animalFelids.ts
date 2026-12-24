import { rgb, type RGB, type P3 } from "./modelGeometry";
import type { AnimalSculpt } from "./animalSculpt";

type Cat = "lion" | "jaguar" | "snowLeopard";
type Ring = [number,number,number,number,number];
const black = rgb("#292721");
const cats = {
  lion: {fur:"#c39257",belly:"#e1c497",x:.81,z:1.04,r:.247,hip:-.62,front:.43,base:.98,width:.59,step:.155},
  jaguar: {fur:"#c18b45",belly:"#efcf98",x:.58,z:.665,r:.225,hip:-.45,front:.32,base:.73,width:.53,step:.133},
  snowLeopard: {fur:"#adafae",belly:"#e7e5df",x:.59,z:.525,r:.177,hip:-.46,front:.34,base:.66,width:.48,step:.12},
} as const;

// Rings describe spine, ribcage and abdomen in metres. The lion stands high in front;
// a jaguar is short-coupled and barrel-chested; the snow leopard stalks under raised haunches.
const trunks:Record<Cat,Ring[]> = {
  lion:[[-.82,0,.70,.11,.14],[-.65,0,.745,.255,.24],[-.39,0,.75,.218,.173],[-.12,0,.77,.19,.16],[.09,0,.76,.241,.247],[.33,0,.782,.274,.32],[.49,0,.84,.231,.276],[.60,0,.924,.17,.164]],
  jaguar:[[-.64,0,.493,.13,.14],[-.505,0,.515,.251,.225],[-.335,0,.508,.254,.191],[-.135,0,.518,.207,.158],[.09,0,.493,.256,.236],[.274,0,.514,.275,.267],[.398,0,.558,.242,.232],[.512,0,.629,.173,.162]],
  snowLeopard:[[-.655,0,.505,.11,.14],[-.534,0,.547,.229,.226],[-.36,0,.532,.211,.157],[-.14,0,.497,.165,.118],[.075,0,.445,.203,.171],[.274,0,.429,.227,.20],[.40,0,.433,.192,.172],[.505,0,.471,.143,.119]],
};

// Render broken rosettes directly on the existing facets (not raised beads). On the jaguar the dark
// centres belong inside a few broad gold patches; on the snow leopard they are open charcoal crescents.
function rosettes(p:AnimalSculpt, body:Ring[], snow:boolean) {
  const edge=rgb(snow?"#54585a":"#493323");
  for(const s of [-1,1]) for(let i=1;i<=5;i++) for(let b=0;b<3;b++){
    if((i+b*3)%8===0)continue;
    const theta=(b-1)*Math.PI/4, end=theta+Math.PI/4, A=body[i], B=body[i+1];
    const pos=(u:number,t:number):P3=>{
      const ay=Math.cos(theta),by=Math.cos(end),az=Math.sin(theta),bz=Math.sin(end);
      // The side mirrors the diagonal between the two triangles of each loft panel.
      const w=s===1?(u+t<=1?[1-u-t,t,u,0]:[0,1-u,1-t,u+t-1]):(u<=t?[1-t,t-u,0,u]:[1-u,0,u-t,t]);
      return [A[0]*(1-u)+B[0]*u,s*((w[0]*ay+w[1]*by)*A[3]+(w[2]*ay+w[3]*by)*B[3]+.0025*(ay*(1-t)+by*t)),A[2]*(1-u)+B[2]*u+(w[0]*az+w[1]*bz)*A[4]+(w[2]*az+w[3]*bz)*B[4]+.0025*(az*(1-t)+bz*t)];
    };
    const h=(i*17+b*23+(s+1)*3)%11, u=.42+h*.015,v=.42+((i+b)%3)*.06;
    const pts=(k:number)=>Array.from({length:5},(_,j)=>{
      const a=j*2*Math.PI/5+h*.27, tooth=1+(((i+j*3)%4)-1.5)*.085;
      return pos(u+Math.cos(a)*(.21+.025*(h%3))*tooth*k,v+Math.sin(a)*(.235+.029*(i%3))*k);
    });
    const o=pts(1), n=pts(snow?.58:.46), tr=(a:P3,b:P3,c:P3)=>s===1?p.tri(a,c,b,edge):p.tri(a,b,c,edge);
    for(let j=0;j<5;j++){if(j===h%5 && (snow || h%3!==0))continue;const k=(j+1)%5;tr(o[j],o[k],n[j]);tr(o[k],n[k],n[j]);}
    if(!snow&&(i+b)%2===0)tr(pos(u-.06,v),pos(u+.06,v-.06),pos(u+.075,v+.09));
  }
}

function face(p:AnimalSculpt,sp:Cat,fur:RGB,belly:RGB) {
  const {x,z,r}=cats[sp], snow=sp==="snowLeopard", lion=sp==="lion";
  const point=(u:number,v:number,h:number):P3=>[x+u*r,v*r,z+h*r];
  const row=(u:number,h:number,w:number,d:number):Ring=>[x+u*r,0,z+h*r,w*r,d*r];
  p.loft([...(lion?[]:[row(-.9,0,.48,.54)]),row(-.54,.035,.87,.85),row(-.04,.03,1,.92),
    row(.39,.01,.95,.81),row(.68,-.10,.78,.62),row(.81,-.19,.47,.42)],fur,belly,8);
  const pad=rgb(snow?"#d6d6cc":lion?"#cfaf80":"#d7b889");
  p.loft([row(.47,-.36,.56,.295),row(.75,-.345,.55,.31),row(.96,-.31,.445,.255),row(1.055,-.29,.34,.178)],pad,belly,6);
  const nose=rgb(lion?"#46312b":"#68514c"), inner=rgb(snow?"#777a79":"#61473b");
  for(const s of [-1,1]){
    const ear=(u:number,v:number,h:number)=>point(u,s*v,h);
    // Short, rounded, forward-facing ears, broad at their bases.
    p.loft([[-.48,.67,.67,.16,.19],[-.32,.725,.745,.265,.32],[-.20,.735,.755,.22,.262],[-.17,.735,.755,.145,.17]].map(([u,v,h,w,d]):Ring=>[x+u*r,s*v*r,z+h*r,w*r,d*r]),fur,fur,7,[fur,fur,fur,inner]);
    p.ball(point(.84,s*.273,-.204),[r*.283,r*.316,r*.205],pad);
    // The wedge-shaped eye lies on an oblique facial plane; the outer corner is higher.
    const ey=(along:number,h:number,bias=0):P3=>point(.573-.59*along+bias,s*(.785+.806*along+bias),.226+h+.17*along);
    const I=ey(-.212,0),O=ey(.206,.025),T=ey(.008,.137),D=ey(-.002,-.107);
    const tri=(a:P3,b:P3,c:P3,k:RGB)=>s>0?p.tri(a,b,c,k):p.tri(a,c,b,k);
    tri(I,O,T,black);tri(I,D,O,black);
    const iris=rgb(snow?"#a0b7a3":"#d9aa59");
    const l=ey(-.18,0,.012),t=ey(.01,.081,.012),o=ey(.153,.009,.012),d=ey(-.009,-.071,.012);
    tri(l,o,t,iris);tri(l,d,o,iris);
    const pl=ey(-.074,.020,.023),pr=ey(.073,.021,.023),pt=ey(.003,.099,.022),pb=ey(-.005,-.048,.023);
    tri(pl,pr,pt,black);tri(pl,pb,pr,black);
    if(!lion){
      const mark=rgb(snow?"#65696a":"#664625");
      for(const [x0,v0,h0] of [[.06,.51,.728],[-.13,.37,.843],[.21,.35,.778]]){
        tri(ear(x0-.13,v0-.015,h0+.049),ear(x0+.13,v0+.018,h0-.044),ear(x0+.01,v0+.12,h0-.06),mark);
      }
      tri(ear(.52,.883,.09),ear(.13,1.006,-.035),ear(.02,1.003,-.16),mark);
      tri(ear(.24,.982,-.16),ear(-.03,.96,-.23),ear(-.16,.957,-.30),mark);
    }
  }
  // Trapezoidal nose leather and centre groove, perched above the two whisker pads.
  const nl=point(1.037,-.210,-.045), nr=point(1.037,.210,-.045),base=point(1.11,0,-.218), ridge=point(.923,0,.073);
  p.tri(nl,nr,ridge,nose);p.tri(nl,base,nr,nose);p.tri(base,point(1.093,.025,-.33),point(1.093,-.025,-.33),black);
}

export function felid(p:AnimalSculpt,sp:Cat,gait:number,swing:number):void{
  const c=cats[sp], lion=sp==="lion", snow=sp==="snowLeopard", fur=rgb(c.fur),belly=rgb(c.belly), body=trunks[sp];
  p.loft(body,fur,belly,8);
  if(!lion)rosettes(p,body,snow);
  if(lion){
    // Full mane around the crown; a darker pointed bib clears the moving forelegs.
    const tawny=rgb("#9d6c3e"), mane=rgb("#78502e"),deep=rgb("#503b2b");
    p.loft([[.33,0,.843,.27,.325],[.49,0,.858,.352,.439],
      [.62,0,.891,.382,.461],[.731,0,.942,.345,.39],[.82,0,1.005,.233,.251]],mane,deep,7,
      [tawny,mane,mane,tawny,tawny],[mane,deep,deep,mane,mane]);
    const g=(v:number,z:number,u:number):P3=>[u,v,z];
    for(const s of [-1,1])for(const [v,z,u] of [[.33,.79,.59],[.28,.65,.57],[.21,.575,.63]]){
      const a=g(s*(v-.025),z+.12,u+.095),b=g(s*(v+.022),z-.028,u-.12),d=g(s*(v+.027),z+.142,u-.06);
      if(s>0)p.tri(a,b,d,mane);else p.tri(a,d,b,mane);
    }
  }
  face(p,sp,fur,belly);
  for(const s of [-1,1])for(const end of [-1,1]){
    const front=end===1,h=c.base,w=c.width;
    const hip=front?c.front:c.hip;
    const step=gait*s*end*c.step, up=Math.max(0,swing*s*end)*h*.15;
    const foot=hip+step+(front?.026:-.053)+s*(front?.035:.055)*(snow?1.7:1);
    const ground=.008;const v=s*w*(front?.326:.35), m=snow?1.20:1;
    // Digitigrade heel sits well behind the back knee; shoulder and hip stay inside the skin.
    p.leg([[foot+.029,v,ground+up,m*h*.103,m*w*.151],[foot+.030,v,.054*h+up,m*h*.109,m*w*.161],
      [foot-.031,v,.129*h+up*.88,h*.061,w*.096],
      [hip+(front?-.009:-.131)+step*.60,v,(front?.32:.315)*h+up*.51,h*(front?.057:.077),w*.109],
      [hip+(front?-.082:.072)+step*.23,v*.99,(front?.51:.50)*h+up*.20,h*(front?.104:.161),w*(front?.137:.172)],
      [hip,v*.59,(front?(snow?.70:.80):(snow?.87:.765))*h,h*(front?.145:.16),w*.177]],fur,5);
  }
  if(lion){
    const dark=rgb("#563924");
    p.tube([[-.72,0,.73],[-.92,.025,.59],[-1.16,.045,.36],[-1.39,.075,.36],[-1.53,.10,.55],[-1.53,.11,.66]],[.05,.042,.032,.029,.026,.025],fur,5);
    p.leg([[-1.53,.11,.587,.035,.030],[-1.55,.11,.662,.071,.061],[-1.535,.11,.73,.053,.045],[-1.50,.11,.779,.008,.008]],dark,6);
  }else if(snow){
    const band=rgb("#66696b");
    const tail:Ring[]=[[-1.72,.26,.617,.009,.010],[-1.684,.27,.628,.047,.05],[-1.60,.26,.607,.073,.075],[-1.49,.241,.536,.091,.087],[-1.38,.201,.456,.101,.092],[-1.29,.168,.417,.103,.096],[-1.20,.125,.397,.106,.10],[-1.13,.101,.401,.111,.10],[-1.04,.073,.424,.109,.105],[-.90,.036,.495,.111,.106],[-.74,.005,.54,.097,.088],[-.53,0,.57,.07,.07]];
    p.loft(tail,fur,belly,6,[band,band,fur,band,fur,fur,band,fur,fur,band,fur,fur]);
  }else{
    const dark=rgb("#503a2a");
    const tail:Ring[]=[[-1.271,.173,.372,.019,.02],[-1.24,.168,.35,.052,.054],[-1.15,.146,.253,.047,.05],[-1.06,.124,.223,.057,.058],[-.95,.095,.254,.064,.061],[-.86,.062,.328,.068,.07],[-.74,.023,.446,.076,.078],[-.55,0,.527,.072,.077]];
    p.loft(tail,fur,belly,6,[dark,dark,fur,dark,fur,fur,fur,fur]);
  }
}
