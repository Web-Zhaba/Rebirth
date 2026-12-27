# Architecture

How the code is laid out and which way the dependencies run. The README's "Under the map" gives the big picture;
this file is the map for working in the repository. Design history lives in git (the old `docs/PLAN-*.md` files; the
last, `docs/PLAN-buildings.md`, one folder per building, was finished on 2026-11-16).

## Repository

| Path | What it holds |
|---|---|
| `src/` | The game (TypeScript, Preact, WebGPU). |
| `index.html` | The game page; entry `src/boot.ts`. |
| `dev/` | Dev-only pages, not part of the build: `dev/villagers.html` previews the resident figures. |
| `public/` | Static files copied as they are (icon, social preview). |
| `env/` | Per-portal build settings, `env/.env.<portal>`, read by `vite build --mode <portal>`. |
| `scripts/` | `build-portals.mjs` (every portal build), `pack.mjs` (archive checks and zips), `bake-biomes.mjs` (bakes `src/world/biomes.png`). |
| `release/` | Output of `npm run build:portals` (ignored): `release/<portal>/` and `release/rebirth-<portal>.zip`. |
| `dist/` | Output of `npm run build`, the site build Vercel serves (ignored). |
| `docs/` | This file, `DEVELOPMENT.md` (branches, releases, publishing), `ROADMAP.md` (open work). |
| `PRODUCT.md`, `DESIGN.md` | Product brief and visual design system. |
| `AGENTS.md` | The short guide for coding agents: commands, layer rules, conventions. This file is the detailed map. |
| `.claude/`, `.github/agents`, `.github/skills`, `.github/hooks`, `.impeccable/` | Agent tooling: skills, agents, the dev benchmark (`.claude/bench.js`), preview servers (`.claude/launch.json`). |

## Source modules

```
boot.ts ─► platform/ (portal SDK) ─► main.ts
                                      │
             ┌────────────────────────┼─────────────────────────┐
             ▼                        ▼                         ▼
          ui/ (Preact)          view/ (View API)           simClient.ts
             │                        │                         │ postMessage
             │                        ▼                         ▼
             │                  view/engine/ ─► engine/     sim/worker.ts ─► sim/handler.ts
             │                  view/layers/                    (the rules, in a Web Worker)
             └──────► map/ (tools, model geometry) ◄──┘
                      world/ (real-world data: tiles, DEM, places, Wikipedia, biomes)
```

| Module | Owns |
|---|---|
| `boot.ts`, `main.ts` | Start-up: the portal SDK first (it sets the language), then the engine, the UI and the sim worker. |
| `platform/` | One adapter per portal, picked at build time by `VITE_PLATFORM`; the standalone build has none. |
| `buildings/` | One folder per building (`buildings/<id>/`): its rules (`rules.ts`, run in the sim worker), its 3D model (`model.ts`) and its interface (`ui.ts`), listed by one registry per layer. See "Buildings" below. |
| `sim/` | Every game rule: residents and households, roads, buildings, production, storages, fields, weather, research, excavation, heritage, museums, the head of the town and its records (`sim/government.ts`), saves and save migrations. The worker keeps save ownership through a Web Lock. It uses IndexedDB by default; CrazyGames storage runs through a message port to the SDK on the main thread. Runs in `sim/worker.ts`; `sim/handler.ts` keeps the session (load, clock, persistence, snapshots), `sim/commands.ts` applies the player's commands through the domain's rules; `sim/protocol.ts` is the message contract. Pure and testable: no DOM, no renderer. |
| `simClient.ts` | The main thread's side of the worker: sends commands, keeps the latest snapshot in signals for the UI and the view. |
| `engine/` | The own WebGPU renderer: globe camera, LOD terrain, vector map streaming and baking, sky, clouds, water, shadows, overlays, picking. Knows nothing of the game's rules. `engine/debug/` holds dev-page helpers. |
| `view/` | The game's window onto the world: `view/view.ts` is the API that UI and tools use; `view/engine/` implements it on the engine (forest, fields, models, residents, weather, labels); `view/layers/` turns sim snapshots into drawable layers. |
| `map/` | Client-side game tools (roads, strokes, land, placement, reveal) and the geometry of what is drawn: town, road, tree, ruin and resident models; the cloud model (`map/clouds/`) shared by the engine and the view. |
| `world/` | Real-world inputs: tile and DEM fetching, the local metric frame, place search, Wikipedia articles, old streets and buildings from OpenStreetMap, biomes, site sampling. |
| `ui/` | Preact components (`*.tsx`), their pure view models (`*Model.ts`, unit-tested), styles (`*.css`, tokens in `tokens.css`) and the component kit (`ui/kit/`). |
| `pace/` | The balance harness (`npm run pace`): a headless town played through the real handler. |
| `i18n.ts` | `L(ru, en)`: every text in both languages, the language fixed at start. |

## Rules of thumb

- Game state lives in the worker. The main thread renders snapshots and asks focused queries; it never decides a rule.
- UI and tools talk to `view/view.ts`, never to `engine/` directly.
- Logic goes into pure functions next to their tests (`foo.ts` + `foo.test.ts`); components and render code stay thin.
- Tech upgrades are variants of existing tools, not new build-bar buttons.
- Saves must load in any later version: each format change comes with a migration in `sim/saveMigrations.ts`.


## Globe startup

`src/engine/bake/overview.pack` is the pre-baked z0 globe: one height page and one colour, water and cover page. The usual
tile streams still fetch detail and supply z0 if the package is unavailable. Run `node scripts/bake-overview.mjs` with
Chrome to regenerate the package after changing the drape palette, biome raster or page format.

## Biomes, forests and world wonders

The geographic raster identifies an ecoregion at real coordinates. Its stable IDs belong to the biome catalog.
The ground reads the catalog's terrain colours, the weather model reads its climate, and the forest reads a
weighted species mix for each biome. Local landcover still decides where a forest can grow. The GPU's models,
impostors and draw slots follow the species registry; a shader edit should not be needed to add a tree.
World wonders are permanent geographic landmarks with their own metric meshes and coordinates, independent
of town buildings, discoveries and simulation state.

- **Add a biome** by appending a row to `src/world/biomeCatalog.ts` with its Russian/English name, colours,
  warmth, moisture and RESOLVE biome number or ecoregion IDs. Specific ecoregions override broad biomes.
  Existing row positions are baked into the PNG. Add its forest mix to `src/world/trees.ts`, then run
  `node scripts/bake-biomes.mjs <path/to/Ecoregions2017>` with the unpacked shapefile basename on Node 24.
  Add a real coordinate to `src/world/biomes.test.ts`. The bundled map is shared by drape, forest, site survey
  and weather sampling. Regional warmth and moisture affect local temperature, rain and soil, while the global
  atmospheric cube keeps its latitude-based model over land and sea.
- **Add a tree** in `src/world/trees.ts` with its typical height in metres and relative weights in its habitats.
  Density sets the occupied fraction of wooded cells; zero leaves them empty. Define its seasonal look, trunk,
  branches and crown in `src/map/treeShapes.ts`. The same mesh supplies the near model and the distant atlas.
  The forest samples the same warped biome map as the ground at the corners of each scatter tile.
  At a boundary, each seeded tree cell picks a biome according to the interpolated weights, then uses
  that biome's density and species mix. `openDensity` controls sparse woody plants on open ground
  (dwarf birch and willow in tundra). Water, mapped ice and monument clearings block them.
- **Add a wonder** in `src/world/wonders.ts`. Supply the model's geographic anchor and its source, a vegetation
  clearing radius in metres, Russian and English names and region labels, and any common alternative names.
  The entry also sets the search camera's heading and pitch in degrees and its scale in metres per CSS pixel.
  Register a local east/north/up mesh in `src/map/wonderModels.ts`; the builders in `src/map/wonders/` are
  examples. The renderer seats each model on streamed terrain and keeps it legible at a distance. Landmarks
  are present before founding and in existing settlements. Both the founding screen and the town's map
  search use this catalog directly, so a new landmark can be found without a geocoding service.
  Run `src/map/wonderModels.test.ts` and `src/world/geocode.test.ts` after adding an entry.

## AI settlements and regional roads

- Local towns use the same road, lot, building, market and save types as the player's town. At founding,
  `world/neighborMap` supplies measured OSM street polylines and building rings to `sim/neighborLayout`.
  Recovered streets can guide the road graph; an old foundation is evidence for choosing a legal site,
  not a new game building or an exact reconstruction. Without a usable plan, a geographic seed chooses
  a branching street pattern. Both paths still require surveyed dry land, elevation and an accessible market.
- `sim/neighborDistrict` re-surveys the next road project as the frontier grows. It does not rebuild a
  town already in a save. Larger V5 settlements retain their authoritative aggregate population, stock,
  assets and trade. A global compact scene-marker projection lets the camera draw their visible built
  environment anywhere on Earth. `view/engine/aggregateTown` uses bounded OpenFreeMap/OSM z14 building
  envelopes and connected dry street vertices via `world/neighborMap`, retaining their geography where available.
  Where observations are sparse, `aggregateStreetPlan` grows non-grid connected street branches from irregular
  sites and checks the displayed dry terrain and grade. Cultural models, occupied housing and approaches are
  a deterministic visual aggregate; no local residents, owner ledgers, tradable road edges or buildings are
  created in the simulation by this camera-only projection. The nearest rendered town
  owns one mesh and vegetation clearing mask; zooming away cancels mesh generation and releases both.
  Local worker scenes always take precedence. Existing saves preserve actual population; the new canon
  starts state capitals at 3,000/5,200 and their smaller settlements at 1,000–1,800.
- `sim/regionalCommunities` derives a bounded roster of candidates from the player's immutable geographic
  anchor. Only strict worker land/DEM observations can admit five to seven independent villages (era 2, 160–420 residents; deterministic per anchor).
  Each gains its declared finite starting aggregate assets once, a zero-balance trade account (no extra
  minted money), and normal markets. The current V5 save retains identity/stock/ownership and validates
  candidate coordinates independently. Surveyed small towns use the same local promotion path as the
  fixed independent boroughs; failed promotion keeps their aggregate authority intact.
- `sim/regionNetwork` looks for complete paths in the measured network, including bounded detailed
  corridors when coarse tiles miss a connection. Different street ends, bridge decks and settlement
  labels do not imply junctions. `sim/regionTerrainLinks` certifies new terminal spurs (up to 1.2 km
  for independent founded communities, not map-label or player gates) and falls back to an independently
  surveyed alignment only where terrain and water permit. Existing positively surveyed major river decks can
  be longer than a newly generated bridge only with independent fine z14 water evidence and strict dry
  bank samples; V5 then shows a low-poly inherited-deck approximation seated at the DEM banks (not a
  measured bridge elevation profile), and transports use that same visual deck. No inferred lake/ocean crossing. A partial saved regional network is retried until the
  nearby independent communities connect if real routes exist. Saved verified links remain authoritative.

## Buildings

Everything about one building lives in `src/buildings/<id>/`, where `<id>` is its template id (a save key: `izba`,
`gumno`, `sawpit` stay as they are; renaming one needs a migration in `sim/saveMigrations.ts`).

| File | Holds | Runs in | Listed by |
|---|---|---|---|
| `rules.ts` | Name, class, lot, size, labor, crew, materials, and the optional parts (`BuildingRules` in `buildings/types.ts`): job title, chronicle line, store room, size class, service, tool wear, reach and the forest or water it needs, dry land, one per town, foundation only, food keeping, what it makes (`produce`: a recipe or the fields' harvest), its weather, and the roles systems look for (a work site, a monument, evening guests, school seats, trade, water, the seat of the town's head). | sim worker | `buildings/rules.ts` (`RULES`, `TemplateId`) |
| `model.ts` | Its 3D model: `build(c)` on the shared kit (`map/townKit.ts`) and forms (`map/townForms.ts`), or `whole(...)` for a model made elsewhere (the temple), plus its smoke and how it sits on the ground. | main thread | `buildings/models.ts` (`MODELS`) |
| `ui.ts` | Its inspector icon, its kind's label on a group tool, or its own build-bar tool: icon, map colour, purpose, site, reach, placing hint (`BuildingUi` in `buildings/uiKit.ts`). | main thread | `buildings/ui.ts` (`UI`) |

Walkable dwelling interiors are enabled in building rules. The pure room plan in `buildings/interior.ts` uses the real
footprint and the same facade choice as the external door. The worker validates the door and fixture reach; the first-person
view draws the private room independently of the outdoor globe. Reloads return the avatar to the doorstep.

A household without a permanent building can have its own temporary shelter (`sim/shelters.ts`). The worker spreads
new shelters along surveyed verges of finished roads, or around the founding camp if no verge is ready. It keeps safe
saved sites, moves conflicting ones when streets, buildings or fields need the land, and removes a shelter when its
family moves into a house. Both hiring and visual trips use its door, facing the street at roadside sites. The shelter is never a `Building`, and it adds no immigrant
capacity or job-attraction bonus. Clusters of shelters lower the mood of nearby housed families. The client draws only
the compact shelter sites from the snapshot.

An open-air workplace registers crew positions in `model.ts` with `c.workSpot(u, v, facing, height)` beside the
props they work with. Spots are used in registration order. They follow the model's rotation and ground seating,
including the height of a deck. The worker sends only the building ID and crew index with the visual rest data.

The sim reads a building through `BUILDINGS` (`sim/buildings.ts`), built from `RULES`; the generic parts of the
building system (floor area, levels and upgrades, storage, labor allocation, placement, the production loop) stay in
`sim/` and ask the rules instead of comparing template ids. `buildings/boundaries.test.ts` keeps it so: the rules
import only leaf modules (`i18n.ts`, `buildings/types.ts`, `buildings/workshop.ts`, `sim/weatherSigns.ts`; types from
anywhere but map, ui, view, engine and world), every building is reachable from the build bar, and no code outside
`src/buildings/` compares a template id (only the balance scenario in `src/pace/` names buildings): it asks the rules
(`needs`, `monument`, `evenings`, `seats`, `isFarm`, `recipeOf`...) or, for a system's own site, the system's
constant (`DIG.template`, `MUSEUM.template`). Nor does it switch on template ids or keep a list or a table keyed by
them: the lists left are of tools and unlocks (`map/tools.ts`, `ui/buildMenu.ts`, `sim/tech.ts`) and the services in
the order of their coverage bits (`sim/services.ts`). `buildings/meshes.test.ts` pins
the mesh of every model: a change meant to alter how a building looks updates its snapshot.

The goods of the stock have one row each in `GOOD_INFO` (`sim/goods.ts`): names, unit, store group, mass, cart load,
trade value and the household need.

### Adding a building

1. Copy the folder of a similar building to `src/buildings/<id>/` and set its numbers and rules in `rules.ts`, its model
   in `model.ts` (or none: it is drawn as a log house), its interface in `ui.ts`.
2. Add one line to each of `buildings/rules.ts`, `buildings/models.ts` and `buildings/ui.ts`; `tsc` reports a registry
   that misses it.
3. Put it on the build bar: its tool in `PlaceTool` / `PLACE_TOOLS` (`map/tools.ts`) and in a category
   (`ui/buildMenu.ts`), or as a kind of a group tool (`PLACE_KINDS` in `map/tools.ts`); new eras prefer a kind over a
   new tool.
4. Open it in the tech tree: `unlocks` and `UNLOCK_NAME` in `sim/tech.ts`. A new icon goes into the icon library
   (`ui/icons.ts`), keyed by its name.
5. Something new to make or a new kind of work is a new rule in `sim/`, as before; a new look of the snapshot
   `npx vitest run -u src/buildings/meshes.test.ts` in the same commit.

## Known cross-layer imports

Held to short allowlists by the boundary tests (`buildings/boundaries.test.ts`, `sim/boundaries.test.ts`,
`ui/boundaries.test.ts`); widen one only with a reason written here:

- `engine/sky/*` reads constants from `map/clouds/` and colours from `ui/palette.ts`; `engine/shadow/shadowMap.ts` reads
  the `ShadowQuality` type from `map/graphicsSettings.ts`, the settings' owner.
- `map/` and `view/` read colours from `ui/palette.ts` (the palette is shared by UI and map rather than owned by the UI);
  `view/layers/buildings.ts` also reads the repeat-click rule of `ui/inputModel.ts`.
- The sim worker reads pure data leaves only: `map/life` (the trip types), `map/geometryClip` (the heraldry flag clip),
  `world/landcover`, `world/terrain` and `world/frame`. Town weather also reads `world/biomeMap` to look up the
  town on the bundled map and `world/biomeCatalog` for its climate and stable save key.
  The region survey reads `world/regionalTiles` and `world/neighborMap`: data-only decoders for regional roads and the local OSM streets/building rings.
  The wildlife simulation reads `world/wildlifeCatalog`, the shared pure catalog of species and biome pairs. Its tests may assert
  through the UI's pure view models.
- `ui/` talks to the view's root modules (`view/view.ts`, `scale`, `selection`...), never to `engine/` or the view's
  implementation folders (`view/engine/`, `view/layers/`): the pointer-picked ids and the field draft live in
  `view/selection.ts`.
- `buildings/` spans the layers on purpose: a building's `model.ts` imports `map/`, its `ui.ts` `ui/` and `sim/`; only its
  `rules.ts` is held to the worker's leaf imports.
