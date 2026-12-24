# Vegetation and terrain residency review

Base: V5 RC 85460ea095df06fdddc130943df97c00058a6cd3. This is a separate
rendering branch, not an economy, save-schema, road, cultural-asset, or astronomy
change. The real vector source, Terrarium and measured Swiss pilot remain the
same. The tree model meshes, species mixes, material and seed functions are unchanged.

## Findings, fixes, and scope

| Priority | Finding | Correction |
|---|---|---|
| P1 | HeightPages retained 512 GPU layers but dropped CPU copies after 64. Returning to a still-resident DEM tile could query an arbitrarily rough CPU ancestor. Camera height, picking and seated models then diverged from the actual GPU surface. Re-fetch could not help: the layer was already resident. | Keep an exact compact CPU backing throughout GPU residency. Terrarium low relief fits a 16-bit delta at its original 1/256 m precision; wide/non-lattice grids retain float32. Neighbour border patches update both CPU representations. A cold point query reads four samples; a held page can be promoted. |
| P1 | Forest.prepare and nearbyTrees used the terrain colour atlas's best(z15) page. Terrain z16 pages do not cover a full z15 scatter tile; retention/eviction depended on camera geometry LOD, not on the forest's footprint. After filling the colour atlas, the same fixed world cells could use z2 instead of z13, losing all mapped woods. | A separate small R8 habitat atlas uses z15 close and z12 further away, both derived from the same authoritative z12 vector tile. The fixed geographic demand is independent of heading and surface LOD and bounded at polar latitudes. Trees skip unknown/non-local height data rather than inventing wooded continents. CPU picking reads the same class IDs as GPU scatter. |
| P1 | Surface colour/water fallback on revisiting after atlas pressure was frequently z2, though the place had already been visited in detail. | Reserve up to 32 existing drape atlas layers for recently visited z12 source coverage. Fine-detail grants use the remaining budget and the existing parent fallback. Full-detail pages are allowed to leave; real coast/land coverage survives the typical return. |
| P2 | The expensive forest job preparation was keyed on every last camera bit, including infinitesimal motion. | Anchored job coordinates can be reused inside a four-metre/roughly 0.5-degree guard. Dispatch/culling still receive the exact current camera and eye-relative correction; no stale culling is reused across motion. Rebuild immediately if mask, height or habitat revision changes. |
| P2 | Tile cover summaries were invalidated by every colour upload elsewhere; game mask textures were destroyed/recreated even when the new bytes were identical. | Key summaries by actual habitat page, compare masks losslessly and update same-size textures in-place. Rebind only on actual resource changes. |
| P2 | Independent habitat requests could otherwise fetch/parse the same OSM source a second time. | Two isolated scheduler IDs and cancellation lanes on the existing drape worker share the bounded parsed-source LRU. A habitat bake skips colour, biome and shore-distance work; verified absent source tiles are retained in the bounded cache. The existing offline pause, retry and upload-queue bounds apply. |

The frame-bound scheduler cancellation, cached CPU tile windows, nested candidate
ranks, per-species instance caps, Hi-Z culling, shadow/mesh/impostor paths, GPU
job buffer capacity growth and disposal, and terrain parent mesh handoff were
reviewed. No instance overflow was observed in the measured route. A different
mechanism was not introduced without a failing case. Meadow tufts still use the
terrain colour/cover material pages for their shading/placement; this work does
not replace the grass renderer. Modern source tiles unavailable offline remain
unavailable, and a sufficiently long flight will eventually evict old regions
from bounded caches; it would be incorrect to invent those missing data.

## Real WebGPU reproducer

Edge on AMD RDNA 4, 1280×720. Browse close to the mapped forest at
41.876°E, 56.266°N; distance 85 m, pitch 78°, heading 32°. Settle, fly twice
east to [41.996,56.296] and [42.116,56.326] at distance 1700 m, pitch 82°,
then disconnect and return to the original pose. Reconnect.

The initial atlas reached 256/256 drape layers. In the original version after
the return, the fixed forest probes found 0 trees and the camera was effectively
below the actual resident scene (sky / undersides); even after network recovery,
the CPU surface could disagree with the still-resident GPU DEM. With the fixes,
the scene stayed above the ground with dense real forest. In the measured final
run the original point remained 129.8631613576 m at CPU and GPU z11 throughout;
the original colour region retained its z12 source fallback offline. The nine
probe habitat pages were z15 while settled, using only z12 or z15 when offline.

The original run had 7,050 deterministic tree coordinates in 25 fixed patches
before travel, zero offline, 7,050 after terrain cover reloaded. In the fixed run
7,055 positions were present initially, 7,050 offline and 7,055 after recovery.
The offline Jaccard match was 6,985/7,120 = 98.10%; after recovery the entire
set matched exactly. The minor variation at a real polygon edge is expected
under the coarser z12 sample of the same source, not a random reseed.

GPU draw counters (all visible/caster objects within the forest system, not a
census of unique trees): warm original/fixed 77,352 / 77,357;
offline 108 / 77,319; after recovery 4,524 / 77,362. Overflow was zero.
The three tested vector sources (Sheksna river, forest and Alpine terrain) gave
byte-identical 65,536-cell habitat class arrays against the existing drape
rasterization, including the water/land cut.

## Performance and memory

The render route also used a stationary close view, 4 s orbit, zoom/pitch to the
horizon, return, offline, reconnect and a real view at the Sheksna bridge. In the
recorded before/after, the four-second turn built 576 / 391 CPU job tables
(576 / 572 actual dispatches), and the post-zoom return 47 / 1.
Both stable views built/dispatched zero jobs once settled. Repeated worker
requests by identical lane/tile key through the route: 158 / 44; total worker jobs
915 / 919. Whole-page HTTP requests to OpenFreeMap: 341 / 349, with the latter
also including the three source-parity checks. This is a tradeoff: stable geographic
coverage, not a promise of fewer unique network requests everywhere. Surface and
habitat bakes avoid separate upstream parse caches.

Dynamic CPU/GPU timings were collected in raw profiles; concurrent other
development work affected them, particularly CPU p95. Reported improvements in
request/rebuild counts and offline coverage do not imply a measured overall FPS
gain. No extra tree mesh atlas or instance capacity was added: 55,705,600 bytes
in the existing instance buffer. The habitat texture is at most 12 MiB of GPU
memory and ~13 MiB of retained class arrays/blocks on the CPU. The drape and height
atlas sizes are unchanged; up to 32 of 256 drape layers are now reserved for
visited source coverage. In the two-flight return, exact CPU height samples +
compact borders consumed ~39.46 MiB (vs a raw-hot-cache ceiling of ~16.25 MiB
before; full GPU-matching CPU coverage is intentional). This is bounded by the
GPU layer capacity. JS heap snapshots are not process RAM or full VRAM.

Evidence includes original/fixed warm, offline and recovered PNGs from the actual
engine, raw frame/request/coordinate logs and the exact reproducer scripts.

