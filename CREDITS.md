# Credits

The in-game «Об игре» dialog (the info button at the right end of the top bar, `src/ui/AboutDialog.tsx`) shows these attributions; keep both in step.

## Icons

- World things (`@iconify-json/game-icons`): icons from [game-icons.net](https://game-icons.net) by Lorc, Delapouite and contributors, licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Interface (`@iconify-json/ph`): [Phosphor Icons](https://phosphoricons.com), MIT license.
- Compiled at build time by `unplugin-icons` (MIT); the used set is listed in `src/ui/icons.ts`.

## Fonts

- PT Serif and PT Sans, by ParaType, SIL Open Font License 1.1, self-hosted through `@fontsource/pt-serif` and `@fontsource/pt-sans` (weights 400 and 700).

## Sound

- Nature recordings from Freesound by jordir (trees), Sheyvan (birdsong), kyles (mountain wind), jakobhandersen (surf) and Soojay (gulls). Weather recordings by Ylmir (rain) and TRP (thunder). All are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). See the [audio source list and edits](src/assets/audio/README.md).
- Settlement effects (axe, hammer, crowd, cart, saw and footsteps) were generated with OpenAI Sound and edited for positional playback. See the [audio notes](src/assets/audio/README.md).
- UI sounds are synthesized in the browser with the Web Audio API (`src/ui/sound.ts`): no audio files, no third-party assets. Off by default; switched on and the volume set in «Настройки».

## Map and text data

- Map data: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), served as vector tiles by [OpenFreeMap](https://openfreemap.org) in the [OpenMapTiles](https://www.openmaptiles.org/) schema (© OpenMapTiles).
- Aggregate-only Lakes route: separately downloadable [geographic dataset](data/official-corridors/lakes.v1.json) © OpenStreetMap contributors, ODbL 1.0; US federal NBI and USGS LiDAR records. [Full source and license notice](data/official-corridors/NOTICE.md). No local 3D bridge model is inferred from this dataset.
- Biomes: [RESOLVE Ecoregions 2017](https://ecoregions.appspot.com) (Dinerstein et al. 2017, "An Ecoregion-Based Approach to Protecting Half the Terrestrial Realm", BioScience), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); rasterised into `src/world/biomes.png` by `scripts/bake-biomes.mjs`.
- Political territory geography: Natural Earth [physical rivers and lake centrelines](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-rivers-lake-centerlines/) (public domain), the existing physical coast and RESOLVE biomes, and Mapzen z6 GMTED2010/ETOPO1 terrain samples. Rebirth computes its own fictional reachability borders; no real modern political boundaries are used.
- Elevation: [Mapzen Terrain Tiles, distributed through AWS Open Data](https://registry.opendata.aws/terrain-tiles/). The source depends on location and zoom; the upstream tile's `x-amz-meta-x-imagery-sources` header identifies its contributors. Rebirth interpolates Terrarium height samples into a globe mesh, clamps submerged terrain to sea level for display, and adds its own lighting, surface materials and snow. This visualization is not an official product of the data providers.
  - European EU-DEM layers: produced using Copernicus data and information funded by the European Union. See [EU-DEM](https://ec.europa.eu/eurostat/web/gisco/geodata/digital-elevation-model/eu-dem) and the [EEA use conditions](https://sdi.eea.europa.eu/catalogue/srv/api/records/3473589f-0854-4601-919e-2e7dd172ff50). The Dolomites detail tiles use EU-DEM.
  - Austrian DGM terrain: © offene Daten Österreichs – Digitales Geländemodell (DGM) Österreich, distributed under [CC BY 3.0 AT](https://creativecommons.org/licenses/by/3.0/at/).
  - World overview: ETOPO1, NOAA/NESDIS/NCEI. Intermediate zooms also include GMTED2010 and SRTM, courtesy of the U.S. Geological Survey. These U.S. federal datasets are not subject to U.S. copyright.
  - For other regions, consult the [provider-by-provider attributions and license notices](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) and [coverage by source](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md). The terms of an individual dataset do not replace the terms of other contributors.
- Camera feel: the fly curve and camera defaults follow [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause), which Rebirth used for rendering before its own WebGPU engine.
- Place and address search: [Photon](https://photon.komoot.io) by komoot, over OpenStreetMap data (© OpenStreetMap contributors, ODbL).
- Article extracts in the notebook: Wikipedia, CC BY-SA 4.0, each with a link to its article.
- Archive details: structured data from [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) (CC0). Photos from [Wikimedia Commons](https://commons.wikimedia.org/) carry the file's credit, license, and source link.
- Nearby historical photographs: [PastVu](https://pastvu.com/). Previews are served by PastVu and link to the original entry.

## Sky

- Star catalogue: adapted [HYG 4.1](https://github.com/astronexus/HYG-Database/blob/main/hyg/README.md) by David Nash / Astronomy Nexus, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Lunar map: NASA Scientific Visualization Studio / Ernie Wright, [CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit/), NASA media guidelines.
- Solar and lunar ephemerides: [Astronomy Engine](https://github.com/cosinekitty/astronomy) by Don Cross, MIT.
- See [asset notes](src/engine/sky/ASSETS.md) for provenance, changes and star catalogue rebuild instructions.

## Optional Matterhorn terrain pilot (swiss-pilot edition only)

© swisstopo. [swissALTI3D](https://www.swisstopo.admin.ch/en/height-model-swissalti3d), 2024, six 2 m source tiles. [OGD terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices). Offline conversion from LV95/LN02, EPSG:5431 to EVRF2000, resampling, quantisation and transition into the existing EU-DEM / Copernicus terrain. The default edition does not contain this pack.
