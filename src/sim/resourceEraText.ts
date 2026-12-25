import type { Pair } from "./resourceRead";

export const eraNames:Pair[]=[["Поселение","Settlement"],["Деревня","Village"],["Город","Town"],["Индустриализация","Industrialisation"],["Электрификация","Electrification"]];
const gates:Pair[]=[
  ["100 жителей, 12 технологий эпохи I","100 residents, 12 first-era technologies"],
  ["Городское ремесло, действующие рынок и управление, доставка","Town craft, staffed market and administration, a delivery"],
  ["Инженерия, выпуск мануфактуры и доставка","Engineering, manufacturing output and a delivery"],
  ["Электрификация, механизированное производство, генерация и работники у исправных машин","Electrification, mechanized output, generation and workers at serviced machines"],
];
export const entryGate=(era:number):Pair=>[
  gates[era-2][0]+"; \u2265 95% сытых, "+(era<=3?7:10)+" дней подряд",
  gates[era-2][1]+"; \u2265 95% fed, "+(era<=3?7:10)+" consecutive days"
];
export function nextGate(era:number,days:number):Pair{
 const [ru,en]=entryGate(era+1),suffix=" · "+days+"/"+(era<3?7:10);
 return [ru+suffix,en+suffix];
}

export const campaignNames:Record<string,Pair>={
  townCraft:["Городское ремесло","Town craft"], engineering:["Инженерия","Engineering"], electrification:["Электрификация","Electrification"],
};
