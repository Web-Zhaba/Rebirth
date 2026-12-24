# Rebirth M2 — ordinary active local V5 performance

Base `c059581caa9a2d323d50129b49f7f8d8281b0207`; candidate `21853844080120dc06526aa2122ffd5941a12b64`. No V4 logic, production rates, quantity, modes, quality, reservation, save schema or gameplay threshold changed. Retained multi-store projection cache.

## Canonical default76 matched gate

Identical G-supplied `qa-m2-performance-final.test.ts` (SHA-256 `AAE3C9EBA98C6F2551DC7BA34691E22AB17E87DEB95D6BBBC48EF2144077AE16`), G measured-geography fixture (41 residents, 23 buildings, test-only); ten matched V4 and V5 default-76 official rendered pairs, alternating order, 144 warm-up ticks + 1440 measured ticks each (1430 ordinary, 10 midnights), one Node24 worker, no GPU/network. Existing game step and snapshot delta, not standalone resource loop. G predeclared upper median (sorted index floor(N/2)) ordinary p95 gate ≤ +15%. Full sample, no removed trials.

| Sample | V4 upper median p95 | V5 upper median p95 | Ratio | Upper median paired ratio | Pairs within +15% |
|---|---:|---:|---:|---:|---:|
| G quiet baseline | 3.7889 ms | 4.5061 ms | 18.93% | 14.70% | 7/10 |
| Candidate | 0.5908 ms | 0.5757 ms | -2.56% | 12.36% | 6/10 |

Candidate passes this predeclared comparison by both aggregate and per-pair upper medians. Conventional averaged-middle candidate p95 median: 0.5395 vs 0.5686 ms, +5.39%; conventional paired median 11.11%. Baseline absolute timings were much higher due to observed unrelated system/user load; do not infer absolute city speedup from the two sessions. Individual pair variance is real. G must verify integrated release SHA, SDK/browser and final build separately.

| Pair | V4 p95 ms | Default76 V5 p95 ms | V5 vs V4 |
|---:|---:|---:|---:|
| 1 | 0.7522 | 0.7917 | +5.25% |
| 2 | 0.6774 | 0.6477 | -4.38% |
| 3 | 0.5908 | 0.6638 | +12.36% |
| 4 | 0.6287 | 0.5363 | -14.70% |
| 5 | 0.4476 | 0.5615 | +25.45% |
| 6 | 0.4826 | 0.5757 | +19.29% |
| 7 | 0.4882 | 0.5364 | +9.87% |
| 8 | 0.4460 | 0.5909 | +32.49% |
| 9 | 0.4560 | 0.5613 | +23.09% |
| 10 | 0.6152 | 0.5615 | -8.73% |

**All twenty V4/V5 final save/state SHA-256, region deltas count and bytes exactly match corresponding G baseline outputs.**
 
## Independent, same-process hot-path A/B

`node perf/bench/inventory/active-resource-local.mjs`: actual baseline and candidate sources, two untimed warm-ups, 10 alternating matched pairs, 8,000 tool work + 800 garments + 1,200 mixed catalog recipe forecast/commit contexts per variant. Includes multiple stores, reservations, varied quantities, quality, seasons, lack of capacity, power fallback. All 10 SHA-256 of exact raw result sequences match. Conventional median 53.37→41.29 ms (-22.64%), paired median -25.28%; 9/10 faster, all samples retained including one slower pair. Microbenchmark is not an FPS/full-city claim.

No new retained caches: per-call ordered owner list and reservation snapshot only; ledger arrays are immutable persistent rows, wear staging uses private copies. Whole-quantity service splits avoid redundant BigInt; product-cap comparison is exact on safe integers (product above safe range exceeds every permissible service). 600 seeded direct ledger differentials + overflow, reservation, exhausted row, tool rank and capacity tests; targeted suite 42/42, final targeted 18/18 and TypeScript clean.

Complete raw samples: `res-local-gate-before.json`, `res-local-gate-after.json`, `res-local-micro.json`.
