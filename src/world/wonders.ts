// Model origins in WGS84 degrees, dimensions in metres. The camera scale is metres per CSS pixel.
interface Wonder {
  lat: number;
  lng: number;
  clearing: number;
  source: string;
  name: readonly [string, string]; // Russian, English; searchable in either language
  region: readonly [string, string];
  aliases: readonly string[];
  camera: { heading: number; pitch: number; mpp: number };
}

export const WONDERS = {
  greatPyramid: {
    lat: 29.97915, lng: 31.13422, clearing: 168, source: "https://www.wikidata.org/wiki/Q37200",
    name: ["Пирамида Хеопса", "Great Pyramid of Giza"], region: ["Гиза, Египет", "Giza, Egypt"],
    aliases: ["Хуфу", "Великая пирамида Гизы", "Khufu", "Cheops"], camera: { heading: 32, pitch: 48, mpp: 1.25 },
  },
  stonehenge: {
    lat: 51.17889, lng: -1.82611, clearing: 23, source: "https://www.wikidata.org/wiki/Q39671",
    name: ["Стоунхендж", "Stonehenge"], region: ["Уилтшир, Великобритания", "Wiltshire, United Kingdom"],
    aliases: ["Стоунхенджский круг"], camera: { heading: 45, pitch: 56, mpp: 0.16 },
  },
  tajMahal: {
    lat: 27.175, lng: 78.04194, clearing: 76, source: "https://www.wikidata.org/wiki/Q19685296",
    name: ["Тадж-Махал", "Taj Mahal"], region: ["Агра, Индия", "Agra, India"],
    aliases: ["Таджмахал", "Tajmahal"], camera: { heading: 8, pitch: 50, mpp: 0.65 },
  },
  christTheRedeemer: {
    lat: -22.95192, lng: -43.21046, clearing: 36, source: "https://www.wikidata.org/wiki/Q79961",
    name: ["Статуя Христа-Искупителя", "Christ the Redeemer"], region: ["Рио-де-Жанейро, Бразилия", "Rio de Janeiro, Brazil"],
    aliases: ["Христос Искупитель", "Cristo Redentor"], camera: { heading: 272, pitch: 62, mpp: 0.27 },
  },
  ahuTongariki: {
    lat: -27.12578, lng: -109.27693, clearing: 56, source: "https://www.openstreetmap.org/way/221696391",
    name: ["Аху-Тонгарики", "Ahu Tongariki"], region: ["Рапа-Нуи, Чили", "Rapa Nui, Chile"],
    aliases: ["моаи", "моай", "moai", "остров Пасхи", "Easter Island", "Рапа Нуи", "Rapa Nui"], camera: { heading: 115, pitch: 62, mpp: 0.35 },
  },
  elCastillo: {
    lat: 20.68289, lng: -88.56861, clearing: 48, source: "https://www.wikidata.org/wiki/Q1128327",
    name: ["Эль-Кастильо", "El Castillo"], region: ["Чичен-Ица, Мексика", "Chichen Itza, Mexico"],
    aliases: ["Чичен Ица", "Chichen Itza", "Пирамида Кукулькана", "Temple of Kukulcan"], camera: { heading: 210, pitch: 55, mpp: 0.28 },
  },
  greatZimbabwe: {
    lat: -20.27293, lng: 30.93431, clearing: 52, source: "https://www.openstreetmap.org/node/3429463210",
    name: ["Большая ограда Зимбабве", "Great Enclosure"], region: ["Большой Зимбабве, Зимбабве", "Great Zimbabwe, Zimbabwe"],
    aliases: ["Великий Зимбабве", "Большой Зимбабве", "Great Zimbabwe", "Коническая башня", "Conical Tower"], camera: { heading: 320, pitch: 48, mpp: 0.4 },
  },
  borobudur: {
    lat: -7.60793, lng: 110.20384, clearing: 94, source: "https://www.wikidata.org/wiki/Q42798",
    name: ["Боробудур", "Borobudur"], region: ["Ява, Индонезия", "Java, Indonesia"],
    aliases: ["Барабудур", "Candi Borobudur", "Barabudur"], camera: { heading: 32, pitch: 45, mpp: 0.5 },
  },
} as const satisfies Record<string, Wonder>;

export type WonderId = keyof typeof WONDERS;
