---
version: 1
slug: "src-ui-resourcestats-tsx"
primary_target: "src/ui/ResourceStats.tsx"
related_targets: ["src/ui/TopBar.tsx", "src/ui/ResourceBook.tsx", "src/ui/resourceLedger.css", "src/ui/resourceHudModel.ts"]
---

# In-game resources

**Operate** within the living 3D world. The player chose one top row centred on the viewport, with treasury, food coverage and shortage signals. Keep the centre of the map open. Inherit the existing tar plates, bark records, icon library, tabular figures and both locales.

**FORM reference** — the shipped town plate (`.tb-plate` and `.topbar .stats` in src/ui/topbar.css, described in DESIGN.md under Components). At 1440×900, the game's town plate and the new inline resource row both extend from y=8 to y=56. The Layers menu in src/ui/LayerBar.tsx supplies the local precedent for a compact dark control opening a light list. This is a local HUD extension with placement specified by the player, so no external concept seed applies.

- Fit the row between the other controls only when both sides have room. Otherwise centre it directly below them. On narrow screens the counters scroll horizontally and the stock book remains reachable.
- Show a physical total per group. Keep cubic metres, tonnes, kilograms and pieces separate. Flag empty grain, logs, planks or stone even if the group total is positive. Keep unknown balances distinct from zero.
- Hover previews exact item quantities. Click or tap pins the list. Keyboard activation opens it and focuses the first item. Escape closes and restores focus for a pinned panel.
- Open a good to inspect its lots, or open the stock book directly to search the current catalog and any acquired later-era goods. Include quality, state, location, storage use, incoming shipments, household and work readiness. Only the book requests the detailed town snapshot.
- Verify with dev/check-resource-sidebar.mjs on an early game and with the late argument on a filled catalog. Check the centre against the viewport, open panels, hover, keyboard, touch and stock quantities against the simulated ledger.
