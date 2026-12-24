# Unified cloud field

Local sky, sun shadows and water reflections sample the same advected WGS84
cloud field. It replaces three independently moving sky domes and the old
kilometre shadow mask (whose 14 degrees/game-day motion was much faster than
the sky). The weather cube remains the large-scale climate forecast and blends
into the settlement's actual weather across 20–60 km. Rain and thunder
increase the common field's optical mass instead of painting a second layer.

The low deck lies at 2.1 km above sea level, with two extra finite-thickness
samples of convective cloud noise at its base and top (no nested light march).
The high cirrus layer lies at 7.6 km and is sheared. Both sky and shadows use
the same physical ray/ellipsoid intersections, sampled from the eye or actual
ground/roof position respectively. The same field and alpha also go into
reflections. A local 8.192 km tile (roughly kilometre-size cells) moves at the
actual weather wind speed in visual real seconds, regardless of compressed
calendar time. The high field advects twice as fast. Both offsets wrap over
an integral common period; disabling motion freezes position, and time steps
following a sleeping tab are bounded. Local weather tick changes ease in.
The actual sun and moon directions determine the coloration of cloud faces,
twilight and lunar illumination. Cloud transmittance masks the existing
celestial catalog and lunar disc after rendering, rather than altering the
catalog.

Stratiform and cumulus profiles differ in threshold and vertical extent; rain
adds dense relief, broken cover permits thin high cirrus. Distant texture
frequencies fade by the physical projected pixel footprint. The globe uses a
low-resolution, large-scale aggregate of the same forecast and cloud field
instead of the old 24–80-step march plus light marches. Map-scale cloud
overlays still fade away at the existing zoom range to keep settlements
readable. This is a bounded 2.5D optical approximation, not a meteorological
fluid simulation or fully volumetric high-altitude flight renderer.

## Reproduction and tests

`perf/bench/gfx/clouds.cjs` uses headless hardware WebGPU, a fresh isolated
browser context, fixed founding timestamp, matching location and actual
ephemeris (not a synthetic star sky). Start Vite for the branch and baseline,
then run sequentially from the branch root; `NODE_PATH` points to the installed
playwright-core parent directory. Optional `CLOUD_BROWSER` selects browser
channel (default msedge); `CLOUD_SCENES` lists individual scenes.

```sh
node perf/bench/gfx/clouds.cjs <dir> <baseline-port> before
node perf/bench/gfx/clouds.cjs <dir> <branch-port> after
```

DEV `window.engineWeather.override` supports `cloudCover`, `cloudType`,
and `cloudTime` (visual seconds); these override both visible clouds and ground
shadows, not the simulation. The motion pair advances 120 visual seconds at
8 m/s (960 m for the low layer, 1920 m for cirrus) without advancing the sun,
game clock or camera. Pure tests cover eye/sun-ray intersection identity,
terrain elevation, curvature, physical wind, step partition, pause/wrap and
optical opacity. Star count and coordinates, `stars.pack`, `moon-nasa.jpg`,
celestial and astronomy code are unchanged.

## Measurements

AMD RDNA 4, Edge hardware WebGPU, 1440 × 900. Same fixed noon camera,
settlement seed and local weather pin, compared with cf761fea. Warmups and
1.8 s timed windows; results are directional rather than a full-city or mobile
benchmark. Median CPU/GPU milliseconds:

| Scene | Before CPU/GPU | After CPU/GPU |
| --- | ---: | ---: |
| Player eye | 0.2 / 0.52 | 0.2 / 0.67 |
| 6 km map | 0.1 / 0.63 | 0.2 / 0.81 |
| Distant map | 0.2 / 0.64 | 0.2 / 0.44 |

The final distant-map sample was rerun on its own after coarse LOD adjustment
(GPU p95 1.15 ms); timing varies with scene order and cache. The other scene
captures were made before that last coarse-only LOD refinement. No claim of
speedup in local scenes: the richer shared field costs about 0.15–0.18 ms GPU
in these static samples. No WGSL validation errors in the browser runs.
