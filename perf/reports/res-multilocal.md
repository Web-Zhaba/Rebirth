# Multi-local SaveV5 validation scale

Node v24.24.0, same developer Windows PC, 7 runs per shape, median. Synthetic 1000 occupied bags with one grain row per active local town, plus one distant aggregate with 1 million virtual ordinal addresses and no allocated bags. The roster is IDs only, not a fully simulated town scene. Timings are CPU wall time for the validator on parsed data and the structured-clone-plus-validation operation. Compression is measured gzip of UTF-8 JSON, before base64/portal envelope. No GPU or game FPS measurement.

| Detailed neighbors | Occupied bags | Validation | Clone + validation | JSON bytes | gzip bytes |
|---:|---:|---:|---:|---:|---:|
| 0 | 1000 | 1.29 ms | 5.82 ms | 95211 | 9079 |
| 8 | 9000 | 8.61 ms | 48.27 ms | 851402 | 75322 |
| 64 | 65000 | 66.77 ms | 286.96 ms | 6145076 | 539804 |

The bounded validator scales by actual local detail and occupied inventory, not virtual ordinal population. An upper-bound model of 64 nearby detailed towns with 1,000 occupied bags each already takes approximately 287 ms to clone/validate and 720 kB base64 before portal keys, old archive, full building/road/roster data. This is not a promise of portal fit; detailed simulation/representation should stay bounded by actual surveyed settlements and use coalesced autosaves.

Reproduce: `node perf/bench/inventory/multilocal-save.mjs`; raw samples in `res-multilocal-bench.json`. Core tests: `vitest run src/sim/saveV5MultiLocal.test.ts src/sim/saveV5.test.ts src/sim/resourceSessionIntegration.test.ts src/sim/worldMarketCanon.test.ts src/sim/resourceCore.test.ts`; 22/22 passed on Node 24, tsc clean. Branch schema code 8f6c996.
