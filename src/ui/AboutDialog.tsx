import "./journal.css";
import { signal } from "@preact/signals";
import { Dialog } from "./kit";
import { L } from "../i18n";
import { externalLinksAllowed } from "../platform";

export const aboutOpen = signal(false);

const LINKS: { name: string; href: string; what: string }[] = [
  { name: "game-icons.net", href: "https://game-icons.net", what: L("значки построек, товаров и находок: Lorc, Delapouite и другие авторы, CC BY 3.0", "icons for buildings, goods and finds: Lorc, Delapouite and other authors, CC BY 3.0") },
  { name: "Phosphor Icons", href: "https://phosphoricons.com", what: L("значки интерфейса, лицензия MIT", "interface icons, MIT license") },
  { name: L("PT Serif и PT Sans", "PT Serif and PT Sans"), href: "https://www.paratype.com/fonts/pt/pt-serif", what: L("шрифты ParaType, лицензия SIL OFL 1.1", "ParaType fonts, SIL OFL 1.1 license") },
  { name: L("\u00a9 участники OpenStreetMap", "\u00a9 OpenStreetMap contributors"), href: "https://www.openstreetmap.org/copyright", what: L("данные карты, лицензия ODbL", "map data, ODbL license") },
  { name: "OpenFreeMap", href: "https://openfreemap.org", what: L("векторные тайлы", "vector tiles") },
  { name: "\u00a9 OpenMapTiles", href: "https://www.openmaptiles.org/", what: L("схема векторных данных", "vector data schema") },
  { name: "Mapzen / AWS Open Data", href: "https://registry.opendata.aws/terrain-tiles/", what: L("мозаика высот Terrain Tiles; игра интерполирует исходные отметки, добавляет материалы, снег и освещение", "Terrain Tiles mosaic; the game interpolates source heights and adds materials, snow and lighting") },
  ...(import.meta.env.MODE === "swiss-pilot" ? [{ name: "Source: Federal Office of Topography swisstopo", href: "https://www.swisstopo.admin.ch/en/height-model-swissalti3d", what: L("Маттерхорн: swissALTI3D 2024; перепроекция, смена системы высот, уменьшение разрешения и переход к EU-DEM.", "Matterhorn: swissALTI3D 2024; reprojected, datum converted, resampled and blended to EU-DEM.") }] : []),
  { name: "EU-DEM / Copernicus", href: "https://ec.europa.eu/eurostat/web/gisco/geodata/digital-elevation-model/eu-dem", what: L("европейские высоты EU-DEM получены из данных Copernicus при финансировании Европейского союза", "EU-DEM elevations use Copernicus data and information funded by the European Union") },
  { name: "DGM \u00d6sterreich", href: "https://creativecommons.org/licenses/by/3.0/at/", what: L("данные высот Австрии: \u00a9 offene Daten \u00d6sterreichs \u2013 Digitales Gel\u00e4ndemodell (DGM) \u00d6sterreich, CC BY 3.0 AT", "Austrian elevation data: \u00a9 offene Daten \u00d6sterreichs \u2013 Digitales Gel\u00e4ndemodell (DGM) \u00d6sterreich, CC BY 3.0 AT") },
  { name: "NOAA / USGS", href: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md", what: L("глобус: ETOPO1 (NOAA/NCEI); GMTED2010 и SRTM (USGS). По ссылке указаны авторы тайлов для других регионов", "globe: ETOPO1 (NOAA/NCEI); GMTED2010 and SRTM (USGS). See the linked credits for terrain sources in other regions") },
  { name: "RESOLVE Ecoregions 2017", href: "https://ecoregions.appspot.com", what: L("карта биомов (Dinerstein и др., 2017), лицензия CC BY 4.0", "biome map (Dinerstein et al., 2017), CC BY 4.0 license") },
  { name: "MapLibre GL JS", href: "https://maplibre.org", what: L("образец поведения камеры, лицензия BSD-3-Clause", "reference for camera behaviour, BSD-3-Clause license") },
  { name: L("Звуки интерфейса", "Interface sounds"), href: "https://developer.mozilla.org/docs/Web/API/Web_Audio_API", what: L("синтезируются в игре средствами Web Audio API, без сторонних файлов", "synthesized in the game with the Web Audio API, no third-party files") },
  { name: L("Звуки природы", "Nature sounds"), href: "https://freesound.org/", what: L("деревья — jordir, птицы — Sheyvan, ветер в горах — kyles, прибой — jakobhandersen, чайки — Soojay (Freesound, CC0 1.0)", "trees by jordir, birds by Sheyvan, mountain wind by kyles, surf by jakobhandersen, gulls by Soojay (Freesound, CC0 1.0)") },
  { name: L("Звуки погоды", "Weather sounds"), href: "https://creativecommons.org/publicdomain/zero/1.0/", what: L("дождь — Ylmir, гром — TRP (CC0 1.0)", "rain by Ylmir, thunder by TRP (CC0 1.0)") },
  { name: "Photon (komoot)", href: "https://photon.komoot.io", what: L("поиск мест и адресов, данные OpenStreetMap", "place and address search, OpenStreetMap data") },
  { name: L("Википедия", "Wikipedia"), href: L("https://ru.wikipedia.org", "https://en.wikipedia.org"), what: L("статьи о найденных местах, CC BY-SA 4.0", "articles about places found, CC BY-SA 4.0") },
  { name: L("Викиданные", "Wikidata"), href: "https://www.wikidata.org/wiki/Wikidata:Licensing", what: L("годы и охранные статусы, CC0", "dates and heritage designations, CC0") },
  { name: "HYG 4.1 (David Nash / Astronomy Nexus)", href: "https://github.com/astronexus/HYG-Database/blob/main/hyg/README.md", what: L("адаптированный каталог звёзд, CC BY-SA 4.0", "adapted star catalogue, CC BY-SA 4.0") },
  { name: "NASA SVS / Ernie Wright", href: "https://science.nasa.gov/svs/cgi-moon-kit/", what: L("карта поверхности Луны по данным LRO", "lunar surface map from LRO data") },
  { name: "Astronomy Engine (Don Cross)", href: "https://github.com/cosinekitty/astronomy", what: L("эфемериды Солнца и Луны, MIT", "solar and lunar ephemerides, MIT") },
  { name: "Wikimedia Commons", href: "https://commons.wikimedia.org/", what: L("фотографии с указанием автора и лицензии", "photos with individual credits and licenses") },
  { name: "PastVu", href: "https://pastvu.com/", what: L("архивные фотографии с привязкой к карте", "geotagged historical photographs") },
];

// «Об игре»: every attribution the licences ask for. The source list is CREDITS.md.
export function AboutDialog() {
  if (!aboutOpen.value) return null;
  return (
    <Dialog title={L("Об игре", "About the game")} class="about" onClose={() => (aboutOpen.value = false)}>
      <p class="about-lead">{L("Rebirth — градостроительная игра на настоящей карте: основываешь поселение, ведёшь раскопки и смотришь, как оно растёт.", "Rebirth is a city-building game on the real map: you found a settlement, run digs and watch it grow.")}</p>
      <h3 class="about-sub">{L("Благодарности и лицензии", "Credits and licenses")}</h3>
      <ul class="about-list">
        <li>
          {L("Дальние маршруты: \u00a9 участники OpenStreetMap (ODbL 1.0); федеральные данные NBI/USGS.", "Long-distance routes: \u00a9 OpenStreetMap contributors (ODbL 1.0); NBI/USGS federal data.")}
          {" "}<a href="./data/official-corridors/lakes.v1.json" download>{L("Данные маршрута", "Route data")}</a>
          {" · "}<a href="./data/official-corridors/NOTICE.md" download>{L("Лицензия и источники", "License and sources")}</a>
        </li>
        {LINKS.map((l) => (
          <li key={l.name}>
            {externalLinksAllowed ? <a href={l.href} target="_blank" rel="noopener">{l.name}</a> : l.name}
            {" — "}
            {l.what}
          </li>
        ))}
      </ul>
      <p class="about-version">{L("Версия", "Version")} {__APP_VERSION__}</p>
    </Dialog>
  );
}
