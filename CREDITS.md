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
- Biomes: [RESOLVE Ecoregions 2017](https://ecoregions.appspot.com) (Dinerstein et al. 2017, "An Ecoregion-Based Approach to Protecting Half the Terrestrial Realm", BioScience), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); rasterised into `src/world/biomes.png` by `scripts/bake-biomes.mjs`.
- Terrain: Mapzen / [AWS Open Data](https://registry.opendata.aws/terrain-tiles/) Terrain Tiles (Terrarium encoding). The map attribution strings are in `src/map/style.ts`.
- Camera feel: the fly curve and camera defaults follow [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause), which Rebirth used for rendering before its own WebGPU engine.
- Place and address search: [Photon](https://photon.komoot.io) by komoot, over OpenStreetMap data (© OpenStreetMap contributors, ODbL).
- Article extracts in the notebook: Wikipedia, CC BY-SA 4.0, each with a link to its article.
- Archive details: structured data from [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) (CC0). Photos from [Wikimedia Commons](https://commons.wikimedia.org/) carry the file's credit, license, and source link.

## Sky

- Star catalogue: adapted [HYG 4.1](https://github.com/astronexus/HYG-Database/blob/main/hyg/README.md) by David Nash / Astronomy Nexus, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Lunar map: NASA Scientific Visualization Studio / Ernie Wright, [CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit/), NASA media guidelines.
- Solar and lunar ephemerides: [Astronomy Engine](https://github.com/cosinekitty/astronomy) by Don Cross, MIT.
- See [asset notes](src/engine/sky/ASSETS.md) for provenance, changes and star catalogue rebuild instructions.
