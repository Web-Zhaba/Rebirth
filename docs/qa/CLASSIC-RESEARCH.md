# Classic research register on M2

Production route: open the town, then **Research** in the top bar (shortcut **N**). The register and desk are shared with the old UI. The five-era campaign takes its timing, dependencies, recipes and gate streaks from V5. No save migration.

## Repeat the browser check

1. Build the candidate with `npm run build`. Optionally build baseline main (`8db5ae6`) and pre-fix M2 (`0581c1c`) into separate directories. Do not change branches in a player's working tree.
2. With `SCIENCE_QA=1`, run `npx vitest run dev/scienceSeed.test.ts` from the candidate. It generates disposable town fixtures with game constructors, including a validated era-III game one tick away from finishing Engineering. No user save is read.
3. Set `MAIN_DIST` and `BEFORE_DIST` to the optional baselines, `PLAYWRIGHT_MODULE` to an installed Playwright Core if necessary, and optionally `EDGE_EXE`. Run `node dev/science-live.mjs`. For the candidate alone use `node dev/science-live.mjs fixed:ru fixed:en late:en`.
4. The runner serves built assets on localhost in fresh browser contexts. It seeds only their own IndexedDB, then uses the actual public game UI and worker commands. The full Russian case starts Carpentry from zero, queues Storing supplies, waits several real minutes at the normal selectable 4× speed, pauses, reloads and checks the result. The English case covers undoing both kinds of research order, an unavailable later technology, a mobile viewport and late-era completion. `QUICK=1` omits the long Russian completion/reload.
5. Screenshots are saved under `.capture/science-evidence/`. The benchmarks here are behavioral, not an FPS measurement.
