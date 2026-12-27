# Town weather rendering

Measured with `perf/bench/gfx/weather.cjs` on 2026-12-13 in headless Chrome with hardware WebGPU, AMD RDNA 4, a 1440 × 900 viewport, summer vegetation, a fixed sun and a paused simulation. Each row is a repeated frame at a fixed camera, with 12 s initial warmup and 1.5 s between effects. Each sample covers 2.8 s. The forest and town cameras look across the same clearing towards trees at distances of 110 m and 480 m. The desert camera is 36 m from its target.

| Camera | Weather | GPU median (ms) | GPU p95 (ms) |
| --- | --- | ---: | ---: |
| Desert | Clear | 0.44 | 0.54 |
| Desert | Approaching wall | 0.46 | 0.54 |
| Desert | Dust peak | 0.47 | 0.56 |
| Desert | Clear again | 0.44 | 0.51 |
| Forest | Clear | 0.81 | 0.94 |
| Forest | Rain and thunderclouds | 0.87 | 1.00 |
| Forest | Burning tree | 0.81 | 0.93 |
| Forest | Clear again | 0.82 | 0.94 |
| Town | Clear | 0.35 | 0.40 |
| Town | Dust peak | 0.37 | 0.43 |
| Town | Rain and thunderclouds | 0.37 | 0.43 |
| Town | Burning tree | 0.34 | 0.40 |
| Town | Clear again | 0.35 | 0.40 |

These are comparisons of enabled and idle effects within one build. The returning baseline gives an indication of noise. The bolt is triggered for a screenshot **after** the timed sample. Its transient peak, initial pipeline compilation, moving cameras, simulation load, integrated GPUs and full cities are outside these measurements. Median CPU frame time ranged from 0.1 to 0.3 ms.

## Building durability and well dispatch

The roof benchmark uses 504 active buildings and 234 residents on the generated town road network. One existing lot acts as a well. It repeats a ten-minute incident step in dry conditions with 14 m/s wind, including routing, water delivery, exposure checks and durability changes. Values are medians of seven batches of 250 iterations after two warmup batches.

| Burning buildings | Carriers | Incident step, µs |
| ---: | ---: | ---: |
| 1 | 3 | 136.87 |
| 6 | 4 | 133.38 |
| 12 | 4 | 101.52 |

At the 12-building cap there are no additional roofs to ignite. These are isolated simulation costs. The full economy, critical closures and GPU frame time are outside this benchmark.

A separate local Chrome smoke test used five wooden houses in a row, a smithy and one well on a finished road. With fixed dry weather, 14 m/s eastward wind and response disabled, all five houses closed for repairs. With automatic response enabled from the start, the first fire went out in two steps at 98.24% remaining durability and the other buildings were unharmed. Turning on response after two roofs ignited showed four carriers and the priority control in the inspector.

## Large forest and structure fires

Static preview at 1440 × 900 on AMD RDNA 4, local headless Chrome with hardware WebGPU, 110 m camera distance and paused simulation. Measurements are from the same run. The dense preview isolates fire rendering and excludes evolving scars, mask rebuilds and town updates.

| Active sites | Median GPU ms | p95 GPU ms |
| ---: | ---: | ---: |
| 0 | 0.85 | 0.85 |
| 1 | 0.86 | 0.87 |
| 8 | 0.88 | 0.92 |
| 96 | 1.05 | 1.09 |
| 1 | 0.85 | 0.86 |
| 0 | 0.85 | 0.85 |

In the Node benchmark (504 buildings, 72 road edges), median incident times were 0.09 µs idle, 33.29 µs for one stand and 39.95 µs for eight. With 384 existing scars, 80 stands eligible for spread took 125.11 µs and 96 at capacity took 84.60 µs. The full front skips propagation until space becomes available. The measurements exclude the rest of the simulation, a damage transition and the cost of rendering moving scenes.

A separate smoke test used a real woodland survey at 56.26193° N, 41.86946° E with a test house 64 m east and 16 m north of the planned strike, fixed dry weather, seed 1 and wind 14 m/s. The incident reached 80 simultaneous sites, burned 512 forest cells and left the house in paid repair. A snapshot with 25 sites showed roof flames and the building alert. The final snapshot at minute 1520 had no active emitters.

## Earlier eight-tree benchmark

A separate run on the same adapter and viewport used the 110 m camera with dry weather and constant sun. The first and last rows bracket the test. The forest fire preview used the full near-camera particle budget.

| Burning trees | GPU median (ms) | GPU p95 (ms) |
| ---: | ---: | ---: |
| 0 | 0.51 | 0.53 |
| 1 | 0.50 | 0.53 |
| 8 | 0.51 | 0.55 |
| 1 | 0.52 | 0.54 |
| 0 | 0.51 | 0.53 |

In a separate Node benchmark, the incident step took 0.09 µs with no incident, 37.61 µs with one tree, 41.71 µs with six trees eligible for spread and 39.07 µs at the eight-tree cap. Each value is the median of nine batches of 1,000 identical steps after three warmup batches. The test town had 504 buildings and 72 road edges. The fire was outside town on a synthetic, fully wooded survey. This isolates ongoing incident costs. Survey, strike planning, save I/O, full game ticks and changes to the forest mask are outside these numbers.

A separate smoke test used the worker survey saved for a new town at 56.26193° N, 41.86946° E. With a forced dry storm, seed 1, 14 m/s wind, zero surface moisture and no forestry crews, the incident reached eight simultaneously active trees. All 24 lost positions also returned forest in independent point queries. The rendered snapshot showed the eight active points and an alert, then charred stems after the fire.

## Reproduction

Start Vite with `npm run dev -- --host 127.0.0.1`, put `playwright-core` on NODE_PATH as in the horizon benchmark, then run each scene separately.

```sh
node perf/bench/gfx/weather.cjs <output-directory> 5173 desert
node perf/bench/gfx/weather.cjs <output-directory> 5173 forest
node perf/bench/gfx/weather.cjs <output-directory> 5173 town
node perf/bench/gfx/weather.cjs <output-directory> 5173 wildfire
npx vitest run --config vitest.perf.config.ts perf/bench/sim/wildfire.test.ts --silent=false --reporter=verbose
```

The benchmark uses a temporary Chrome profile and creates a fresh town. Compare the JSON and canvas images together. Check the horizon, foliage wind, rainfall, motion of dust and readability above the town. For visual timing checks use the DEV panel, which also works while paused.

## House fire and evacuation, 2026-12-14

Local Chrome WebGPU capture using .claude/bench.js, AMD RDNA 4, 1440 × 900. Fixed 31 m camera, summer, seven buildings and 14 residents. Worker paused on injected town snapshots, visual motion running. Each 3.5 s sample follows 1.8 s warmup. The active snapshot has two burning homes, four carriers and four evacuees.

| Snapshot in capture order | CPU median / p95 (ms) | GPU median / p95 (ms) |
| --- | ---: | ---: |
| Intact | 0.20 / 0.30 | 0.25 / 0.26 |
| Durability 26% and 58% | 0.20 / 0.30 | 0.26 / 0.27 |
| Active response | 0.50 / 0.70 | 0.44 / 0.46 |
| Intact again | 0.30 / 0.40 | 0.44 / 0.46 |

The last control varied from the first. These are scene timings, insufficient to isolate the water shader cost or predict total frame rate. The worker and large settlement performance are outside this capture.
