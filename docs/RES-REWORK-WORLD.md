# C · Earth canon / Rebirth V5

**Pinned data:** `rebirth_earth_v1`, seed `0x52425631`, artifact digest
`7af654ecb985b7d848e9cb128975531999e5faf638b290e2ee91655a5974305e`.
**Later update:** the original continental influence overview has been replaced by [compact political tiles](POLITICAL-TILES.md); the fixed geography and identities below still apply.

The original political concepts and two-language cards describe fictional polities, not modern political borders.
19 cards, 57 permanent starting towns (19 capitals); no player point, founding clock, OSM request or economy chooses their identities.
The optional, versioned set of 19 free boroughs is separate: enable *before* market initialization for a scenario that uses it. No random villages are generated nearby.

## Contracts for the integrator

* C depends only on A0. `worldCanon`: frozen `CANON_FACTIONS`, `CANON_NODES`, `INDEPENDENT_NODES`, `INITIAL_RELATIONS`, `factionCard(id)`, `validateCanon()`.
  Cards store RU/EN pairs; the active UI chooses with L. Relationships never imply roads.
* `makeWorld()` returns an **unfounded** V5 root with no funding, no inventories minted and no shipments. If M2 includes the boroughs call
  `includeIndependentCommunities(w)` before any founding. D prepares economic reserves, treasury and trade accounts in its own transaction;
  optional player-facing map uses `worldSummary()` even before the first city. Never persist an unfounded root as a playable save.
* `foundingPreview(w,factionId,lngLat)`: synchronous geographic triage. `surveyFoundSite(lngLat)` in `canonRegionSurvey`: on the worker, exact land/water/ice and slope from local tiles, fails closed if unavailable. The UI's Site.water is a **neighborhood fraction**, not proof of a dry lot.
  `applyFoundingGeography(w,request,survey)` stages one local pointer `settlement.player.01`. It returns a new world, never credits money.
  Set the pointer's population to the actual starter roster; commit D's grant, the local state and this world atomically, serialize founding commands and revalidate the current root after awaiting the survey. A repeat cannot grant twice. No paid/reserved charter is created by a preview.
* Save policy: `canonIdentity`, `canonRoster` and `validWorldIdentities` **after** structural V5 validation. Fixed geographic/cultural identities cannot drift; own-faction leader generations 01–07, mutable owner/era/population/doctrine permitted.
* `canonicalRegion(w,origin,radiusKm=65)`: fixed geographic bins, live marker population, bounded rows, zero stock copied. `surveyCanonicalRegion(w,origin,home,prior)` runs the existing physical road/hydrology checks *only* for canonical IDs. Unavailable survey preserves known nodes and prior roads; not a new local town or alternate stock system. V4's `worldRegion/makeRegion` retain old save compatibility; **do not call them in V5**. No speculative sea route: a port agreement without a certified route means no dispatch. `regionalAdjacency(w,region)` measures already-surveyed connected line sections; player road access remains the responsibility of the existing gate/route engine.
* `influenceAt(lngLat,world?)` gives kind (water/restricted/charter/sphere), sphere, owner, contested and cell ID. Water has no controller. Prebaked influence has 0.5° cells; independent 0.1° administrative cells initially have jurisdiction only at a settlement; buildings/stock/population are not inferred from a painted cell.
  `recalculateAffectedCells(w,ids,formerPositions?)` mutates at most nine candidate cells per current/former anchor and returns actual changed IDs. Only dispatch on political changes. It never grants control to another cell based on a map colour.
  `cellsInBounds([west,south,east,north],0..6,w?)` is capped, supports date-line wrapping and returns *display tiles*. Their rectangles can straddle the coast; the renderer should stencil them to the real land and pick exact coordinates. Do not query every frame when bounds and revision are unchanged.
* G owns the handler/client entry point. This scoped commit does not change dev, the old founding screen, GPU shaders, savings, or account IDs on the player's device.

## Reproduce the atlas (offline once inputs are available)

Download `ne_50m_land.zip` and `ne_50m_lakes.zip` from the Natural Earth [50m physical series](https://www.naturalearthdata.com/downloads/50m-physical-vectors/).
Natural Earth is [public domain](https://www.naturalearthdata.com/about/terms-of-use/). The existing Rebirth biome raster is based on [RESOLVE Ecoregions 2017](https://ecoregions.appspot.com/), Dinerstein et al., CC BY 4.0. No country boundaries, device weather or online map response are used.
Run `python scripts/bake-canon.py <zip-directory>` with Pillow and NumPy. Both archives have pinned hashes. The baker rasterizes land minus major lakes at 0.05°, uses the project's climate, regional geographic envelopes, distance to all three towns per faction, ID tie-break and explicit overlaps. Input/output digests are recorded. Faction roster is authored only once.
Cells are an **overview**: small islands, narrow waterways, mountain gradients, even whole dry coastal lots may not resolve in that mask. Never interpret it as a passability test.

Five input anchors changed once to a dry inland pixel with four dry neighbours; coordinates below are **longitude, latitude**, not vice versa. All other 52 stayed unchanged.

| ID suffix | Concept anchor | Frozen landing pad |
| --- | --- | --- |
| lakes.01 | −87, 42 (Lake Michigan) | −86.625, 41.825 |
| straits.01 | 28.9, 41 | 28.875, 41.075 |
| monsoon.03 | 80.3, 13.1 | 80.225, 13.075 |
| east_ports.03 | 129.1, 35.2 | 129.075, 35.225 |
| pacific.03 | 178.4, −18.1 | 178.375, −18.075 |

Run `node scripts/check-canon.mjs <evidence-directory>` on Node 24 for the actual before/after Rhine query, an SVG atlas and timings. In one warm CPU run on Ryzen 5 7600X3D, each of 31 samples: median whole world creation **1.58 ms** (p95 1.94); whole-globe LOD0 **0.69 ms** (p95 0.99); one change check **0.20 ms**; marker summary 7,781 UTF-8 bytes. Data artifact 272,692 bytes / 160,935 gzip. Not FPS, tile download, or a full rendered-game measurement. The atlas is a render of the real data queries, not a screenshot of F's final UI.
