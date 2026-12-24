# Orbital cloud volume (follow-up to e4e30ee)

## Visual target and references

Compared against actual satellite/ISS images, not stock cloud textures. The
previous orbital renderer was a broad, mostly smooth optical sheet; at a
tilted angle it had no meaningful relief. The following NASA/NOAA images
informed the new profile and composition:

- [NASA EPIC, 50 years after Blue Marble](https://svs.gsfc.nasa.gov/31205):
  full-disk reference for separated continental weather systems, cloud banks,
  narrow ribbons and clear ocean/land gaps.
- [NASA Long, Tall Shadows](https://science.nasa.gov/earth/earth-observatory/long-tall-shadows-146003/):
  ISS oblique view of cumulonimbus anvils near the terminator. High tops
  remain sunlit, with dark sidewalls and long cast shadows below.
- [NASA Anvil on the Horizon](https://science.nasa.gov/earth/earth-observatory/anvil-on-the-horizon-84778/):
  silhouettes of tall flattening storm tops; not a bright disk printed on
  ground or an independent sky dome.
- [NASA Cyclone Gael](https://science.nasa.gov/earth/earth-observatory/cyclone-gael-36942/):
  curved bands with bright, smaller convective structures embedded within them.
- [NASA Cloud Streets over the Black Sea](https://science.nasa.gov/earth/earth-observatory/cloud-streets-over-the-black-sea-85056/):
  organized low-altitude rolls mixed with individual puffy cells.
- [NOAA ten basic clouds](https://www.noaa.gov/jetstream/clouds/ten-basic-clouds):
  thin high cirrus versus low stratiform sheets and vertically developed
  convective clouds; low Sun colours high ice clouds into twilight.

All textures remain procedural, not satellite pictures of a fixed date.

## What changed

- Real bounded 3D integration through a spherical WGS84-scaled atmospheric
  shell with density varying in all three dimensions. Low strata, taller
  convective towers with variable tops, high ice filaments and dense rain
  fronts share the advected weather field. Height is exaggerated 3x **only
  in the distant map view**; the physical density sampling and sunlight
  calculation use metres at their real altitude. Near-ground sky, reflected
  sky, sun direction and the kilometre shadow phase are unchanged.
- The macro field is a filtered LOD of the same weather cube, ECEF direction
  and integrated wind phase as the local field. A weather-weighted tangent
  vortex warp curves large bands and independent smaller cellular octaves
  break them into clusters. These are visual frontal structures, not invented
  simulated hurricane hazards or a weather prediction.
- Actual view-ray integration of optical depth, fractional support of thin
  layers, adaptive filtering with generated 3D noise mipmaps. Near-normal
  rays reuse their sampled vertical column. Tilted rays evaluate varying
  columns. Bounded neighboring-column illumination estimates directional
  relief and shadowing. True physical planet eclipse and sun colour carry
  the clouds across day, sunset and night; the existing lunar direction
  and lightning cues still illuminate the clouds. Limb rays render volume,
  not a flat shell cut at the planetary silhouette.
- 14/24/36 primary steps at low/medium/high; one or two neighboring light
  columns instead of an unbounded nested light march. Target area is capped
  at 210k/450k/900k pixels, even at 4K. Repeated total GPU frames over 12 ms
  lower the orbital target with hysteresis; quiet frames recover gradually.
  A stationary orbital view can reuse its target briefly. Local sky and ground
  shadows never run this volume pass. The live phase is wrapped at a common
  period compatible with every local and continental octave.
- Chose the third iteration after direct screenshots: first had excessive
  stipple/white rim, second improved relief but still undersampled at full
  disk; final adds mip selection, fractional layer integration, softer
  lighting and an unwarped fine octave. Ground and star catalogues were not
  touched. The result remains a stylized procedural atmosphere, not measured
  live meteorology, not a fully simulated fluid system.

## Reproduction and hardware measurements

Headless Edge, hardware WebGPU, AMD RDNA 4, 1440 × 900. Same fixed founding
timestamp, actual celestial ephemeris and camera for baseline e4e30ee and
after. Natural storm scene selects the strongest deterministic tropical
forecast cell from the same world seed (25 W, 7 N, simulated precipitation
1.65 mm/h); no synthetic global storm override. One moving orbit forces
updates. Static scenes warm then sample 2.1 s; moving orbit 3.5 s. Whole
frame timestamps include other rendering, not standalone cloud GPU kernel.
Browser player-eye upper half (1440 x 450) is pixel-identical in the matching
fixed noon capture. A separate 24-frame orbit is from the actual game canvas.

| Scene | Before CPU/GPU median ms | After CPU/GPU median ms | GPU p95 before/after ms |
| --- | ---: | ---: | ---: |
| Full disk | 0.1 / 0.62 | 0.1 / 0.71 | 0.63 / 0.73 |
| Continental | 0.1 / 1.13 | 0.1 / 1.27 | 1.15 / 1.36 |
| Oblique limb | 0.1 / 1.10 | 0.1 / 1.26 | 1.11 / 1.31 |
| Natural tropical storm | 0.1 / 1.41 | 0.1 / 1.54 | 1.46 / 2.12 |
| Terminator | 0.1 / 0.81 | 0.1 / 0.91 | 0.81 / 0.93 |
| Night | 0.1 / 0.97 | 0.1 / 1.15 | 1.02 / 1.18 |
| Moving orbit | 0.2 / 0.86 | 0.2 / 1.19 | 0.92 / 1.36 |
| Player eye | 0.2 / 0.70 | 0.2 / 0.77 | 1.04 / 1.14 |

Moving orbit on the final branch: low 0.93 / 1.03, medium 1.19 / 1.36,
high 1.43 / 1.65 ms GPU median / p95. The adaptive factor remained 1 on this
discrete GPU; the budget logic is unit-tested, and a 4K screen cap is in place.
No assertion of identical performance on integrated GPUs or large cities.
No WGSL validation errors or page errors in the benchmark. Isolated dev
worktree font asset allow-list warnings do not affect the captured game canvas
or production builds.

2215 tests passed, 3 skipped; TypeScript, normal production and swiss-pilot
production builds passed. New tests cover common phase wrap, fractional
physical layer integration, 3D mip averages and budget hysteresis. The
original real astronomy and Moon images are unchanged.

Run with the same browser and port-specific Vite server, from the updated
worktree:

```sh
NODE_PATH=<playwright-core parent> node perf/bench/gfx/orbital-clouds.cjs <dir> <port> before
NODE_PATH=<playwright-core parent> node perf/bench/gfx/orbital-clouds.cjs <dir> <port> after
```

Optional `CLOUD_QUALITY`, `CLOUD_SCENES`, `CLOUD_BROWSER` and
`CLOUD_MOVIE=1` select the quality, scenes, browser and silent frame sequence.
