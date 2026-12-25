---
version: 1
slug: "src-ui-resourcestats-tsx"
primary_target: "src/ui/ResourceStats.tsx"
related_targets: ["src/ui/LeftPanel.tsx", "src/ui/resourceExperience.css", "src/ui/resourceHudModel.ts"]
---

# In-game resources — surface brief

## Scope and mode

**Operate**, inside the existing **Experience** of the living 3D Earth. Desktop city-builder, Russian and English, with compact landscape and narrow portrait layouts. Only the V5 resource interface is replaced; the surrounding «Береста и грамота» panels, building dock, map layers, alerts and non-resource HUD remain unchanged.

## Job and direction

At a glance, know what is physically in communal stores and how much, in each item's actual units. No mandatory clicks to glance at holdings. The player explicitly rejected a permanent full-width resource strip and chose a compact list on a transparent ground directly underneath the map layers.

- **Always present:** one narrow list; actual nonzero items, food coverage, treasury and critical zero stockouts (grain, logs, planks, stone). Use the existing icon library, Golos labels, tabular figures and tar/bark colors; no cards, no ornamental glass, no invented gradients or delta data.
- **One click for depth:** the All control shows the full current-era catalog (including zeroes), any acquired later-era goods, actual individual batch quality/state/location, storage capacities and incoming shipments in a scrollable non-modal record. A stock row opens its own detail directly. Search is optional, not required. Escape returns focus.
- **Bounded map footprint:** 246px maximum desktop rail width, vertical scroll instead of a screen-spanning bar; shorter list viewport on compact screens; a readable, confined stock book only on demand. No changes to the simulation or save schema.
- **Deliberate local material exception:** the player requested transparency for this resource list. Use a 74% tar scrim without blur, preserving the actual map beneath. Search/detail record and other established surfaces remain opaque. Check contrast against white terrain (worst light backdrop) and dark hover using current tokens.
- **Evidence:** full-size screenshots from the actual V5 worker and WebGPU renderer, early and late catalogs, both locales and three viewports; numeric assertions against the worker ledger, focus/scroll/zero/quality checks.

The user specified the composition and constraints in their request, so the component was shaped directly from that brief rather than generating alternative visual worlds.
