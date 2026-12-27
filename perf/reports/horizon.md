# Ground-level WebGPU benchmark

Baseline `9540504` and the optimized working tree, Chrome with hardware WebGPU on AMD RDNA 4, 1920 × 1080 CSS pixels, no frame cap. Run [horizon.cjs](../bench/gfx/horizon.cjs) from the project root against each dev server separately. The script creates an isolated browser profile, founds a fresh settlement, pauses time, sets a fixed sun, and writes counters and canvas captures. Keep the scene order identical. Each sample covers 4.5 seconds after warm-up. Turns cover 90 degrees after a rehearsal.

| Scene | FPS before / after | Median frame ms | p95 frame ms | Median GPU ms | Terrain grids at end |
| --- | ---: | ---: | ---: | ---: | ---: |
| forest | 626 / 777 | 1.5 / 1.3 | 2.3 / 1.6 | 1.32 / 1.11 | 918 / 609 |
| sweep | 310 / 398 | 3.2 / 2.5 | 4.1 / 3.1 | 1.3 / 1.76 | 899 / 614 |
| low | 506 / 796 | 1.8 / 1.2 | 3 / 1.5 | 1.24 / 1.08 | 914 / 607 |
| turn | 340 / 382 | 2.7 / 2.7 | 3.9 / 3.1 | 1.54 / 1.83 | 894 / 614 |
| tilt | 606 / 690 | 1.6 / 1.4 | 2 / 1.7 | 1.48 / 1.27 | 881 / 599 |
| top | 929 / 1353 | 1 / 0.7 | 1.9 / 0.9 | 0.57 / 0.56 | 116 / 116 |

The low scenes request a 10 m orbit distance and 80° pitch. Ground clearance may reduce the angle. The tilted scene uses 600 m and 75°, the overhead control 2200 m and 0°. These are throughput measurements with streaming active. CPU and GPU overlap. Page arrivals, weather and the adaptive camera lift can differ between runs. FPS here is not a forecast for a large town or another computer.

The static forest drew 49,519 instances from 632,324 candidates in both versions. During the two turns GPU time increased even as throughput improved. At the end of the forest sweep the missing terrain count dropped from 457 to 4, and at the end of the settlement turn from 80 to 2. Streaming and the resulting visibility differ, particularly in the low settlement view. Use the fixed forest for the closest visual comparison.

## What changed

- Terrain selection uses a tangent bound in scaled WGS84 coordinates, allowing for relief, morphing and curvature. Identical views reuse the selection until the height data or selection inputs change. Texture streaming and vertex uploads continue.
- Forest tiles reuse the same local window through a turn while its bounds and height pages are unchanged. Trees within 200 m retain their meshes. Beyond that, small trees can switch to the existing atlas at 28–38 CSS pixels of projected height. Density, tree reach, shadow settings and render scale are unchanged.
- Compare the static forest screenshots for silhouette and density. Snow particles vary. A small blue edge at the bottom right is visible in both versions.

## Resident camera integration

In a development game with residents, use `window.__engine.residentCamera.enter(id)`, then `look(yaw, elevation)` on that controller (degrees relative to travel and the horizon), and `exit()` to restore the previous map view. The camera reads the same route time and station heights as the life layer. It hides the selected figure. Entry returns false without an outdoor pose or ground reference. Losing the pose restores the map. This is a camera API only. Player movement, indoor models and the mode switch UI remain future work.

