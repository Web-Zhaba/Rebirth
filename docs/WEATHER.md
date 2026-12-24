# Weather in Rebirth

## Implementation guide

Dust fronts, wet and dry thunderstorms, snowstorms and blizzards, tropical downpours and monsoons, droughts and heat waves, hurricanes and tornadoes, hail, dense fog, freezing rain and ice fog run in the town simulation. The following sections retain the broader design proposal, including future work.

The new fronts use the same local game clock and compete for a single active front. Monsoons, droughts and heat waves can last several game days. Hurricanes use low-elevation tropical mangroves as a coastal proxy; no storm surge or flood simulation is implied. Hail and freezing rain feed the existing liquid precipitation budgets; the renderer draws fast ice pellets for hail and cool-toned streaks for freezing rain. Dense and ice fog reduce drawing distance at ground level.

- **New phenomenon.** Add a typed `FrontRule` and register it in `FRONTS` in `src/sim/phenomena.ts`. Use a unique random salt and explicit biome weights. Durations and cooldown use game minutes in multiples of 10. The eligibility function returns a probability per three-hour window. The sampler modifies the base climate before soil, ice and crops integrate. Only one front is active at a time.
- **New response.** Use `weatherSigns.ts` for the shared signal and the workplace rules or `weatherEffects.ts` for the response. Ground strikes, crew diversion and burns live in `incidents.ts`, `fieldWork.ts` and `production.ts`. Each pending strike and live fire reserves its stand against extraction. The player can toggle automatic response in settings and on the fire alert. Logging crews respond to forest fires during their shift. Adults can carry well water to buildings day and night. The post-storm excavation opportunity in `digging.ts` costs 30% less work, subject to the existing minimum.
- **Evacuation.** The worker derives evacuation orders for occupied burning homes at snapshot time, with one shared path per address. The renderer staggers departures, holds families outside and only reverses the path for an active home. The player in first-person mode retains control. A blocked exit yields a waiting point. Neither routes nor animation phases are saved.
- **Fire visuals.** The town shader reads separate 63-step fire and weathering channels and shades the existing mesh. Fire chars roofs and walls; wear dulls pigments and leaves damp streaks at the base. BucketMotion places carriers around the well and leaves the doorway clear. The bucket rig supplies the launch point. The GPU handles up to 24 water effects in one draw, with 48 particles per effect and a cutoff at 0.18 metres per pixel. The worker applies suppression independently of visibility and animation speed.
- **Save compatibility.** `savedFront` in `saveMigrations.ts` reconstructs intensity at the saved minute. `save.ts` reads cooldown, surface moisture and excavation offers. `parseIncidents` validates targets and fires. Old towns get no retroactive impact. Add save validation and a round-trip test for new persistent fields.
- **Presentation.** Add the condition name and icon in `ui/weatherModel.ts`, audio response in `ui/weatherSound.ts` and a visual mapping in `view/engine/townWeather.ts`. The weather shader samples the existing cloud noise. An active tree keeps its location while the primary alert moves. All particles share one instanced draw, with fewer sparks and smoke curls in larger or distant fires. Distant illumination is decorative. Actual losses are independent of graphics settings.
- **Precipitation.** The GPU repeats a fixed world-space field in a stable local east/north/up frame. Rotation changes only the view; after a pan, surviving particles keep their prior world positions. Three fixed field sizes crossfade with camera distance. Overhead rain is drawn as short beads instead of end-on lines. This applies to rain, snow, hail and dust.
- **Audio.** The synthesized weather bed still works offline or with no clips available. Optional CC0 field recordings are listed in [the audio credits](../src/assets/audio/README.md); both load only when the relevant sound is audible.
- **Preview.** In a local development town, press Backquote and select a 20-second weather preview. The forest fire demo ignites 96 trees in sequence at the current camera centre. Previewing changes the displayed scene only. Live time still passes unless paused. See [measurements](../perf/reports/weather.md) and `perf/bench/gfx/weather.cjs`. For manual DEV captures, assign `window.engineWeather.override` fields or call `window.engineIncident({ x: 0, y: 0, phase: "burning", flash: true, count: 96, direction: 0.4 })`. Clear the latter with `window.engineIncident(null)`.

## Woodland, wind and recovery

- **Survey.** The worker samples vector land cover when a town has no woodland map. `wildland.ts` stores a bit per 8 m cell within ±768 m east and north of the founding point, with a tighter extent near the poles. Water and mapped rivers are excluded. The immutable survey stays out of UI snapshots. If tiles fail, loading the town again retries the survey. Existing terrain observations can still provide targets.
- **Lightning.** At storm onset, `planStrike` samples up to 24 occupied sectors of 128 m each. The wild pool has first choice in 60% of storms, otherwise managed candidates go first. Both can fall back to the other pool. The selected point is rechecked at impact. A cell represents a stand, with a stable offset for the tree and its charred trunk. No GPU readback or camera position is required.
- **Spread.** Tune `SPREAD` and `spreadChance` in `src/sim/fireSpread.ts`. Every 20 game minutes per burning tree, check eight neighbours on the 8 m grid. A strong wind favours the downwind axis, with diagonal travel discounted by distance. The direction is measured in radians east toward north and persists after a front passes. Wet surface fuel (62% or higher), rain at 0.55 mm/h or more, or snow blocks spread. Rain also cools existing fires. Roads, buildings, fields, cleared areas and sampled breaks in forest cover limit travel. Fine gaps below the sampling resolution can be missed.
- **Limits.** One incident at a time. At most 16 new sites per tick, 96 simultaneous sites, 512 unique forest cells (3.28 ha) and 12 distinct structures. No new ignitions after 18 hours or beyond 320 m from the strike. Each site resolves within 150 minutes. No immediate relay or re-ignition, even after firefighting, repair or reload. The saved origin anchors the limits when the first tree is gone.
- **Structures.** Every eligible burning stand may throw embers up to 20 m from the edge of an active lot. A burning roof can ignite another roof across a wall gap under 18 m. Measure both footprints, including rotated and irregular foundations. Radiant heat falls off rapidly with distance. Downwind embers travel further. Rain, moisture, intensity and both buildings' materials modify the probability. Excavations and construction sites are exempt. No roof-to-forest relay.
- **Materials.** `fireMaterial` uses each building's materials or its template. Stone at more than 12% of the timber quantity counts as mixed, at 45% or above as masonry. These are game balance ratios. Set `fireMaterial` in a template to override them. The three profiles in `fireSpread.ts` separately tune ignition, ember emission and damage.
- **Durability.** Missing durability means 100. At midnight buildings wear naturally, with additional loss from frost/thaw, heavy precipitation, heat and gusts. Peaks of severe fronts are tracked during the day; they are not rerolled on load. Stone is less exposed than timber. Below 10% a structure closes and enters rebuilding at 45% progress; residents and workers are released and completed floors survive. Rebuilding takes a share of the original materials rather than paying for a whole replacement. Spare construction hours repair active buildings, weakest first, if supplies remain; burning buildings are skipped. The inspector shows the remaining price. Every five points lost reduce occupants’ daily mood target by one.
- **Residents.** `bucketCrew.ts` routes adults living within 300 walking metres of a working well to a roof within its 150 m service reach. A well serves four carriers, a roof receives up to three, the town dispatches at most 24. Each resident has one assignment. Longer routes deliver less water per step. Completed road paths drive the visible round trips. Regular production, evening crafts and construction use the remaining roster. Orders are recomputed from live routes each step. The inspector's `setFirePriority` overrides intensity ordering until the chosen roof stops burning. The priority survives a save. Display routes are transient.
- **Forest response.** The nearest logging camp assigns its crew during work hours. Each responding camp gives up production and divides its available effort among eligible forest stands. Roofs require water. A burned stand produces no logs and reduces local forestry yield. Unmanaged patches begin natural recovery after ten days. The incident produces one final loss report.
- **Cost.**** The calm path skips spatial checks. Active ticks use a local road and building shortlist, bucketed patch exclusions and a visited set on spread steps. The renderer batches particle instances, culls distant plumes and reduces the per-site budget as the front grows. Keep `MAX_EMITTERS` in sync with the simulation. Burn marks share the land overlay and fade in recovery stages.

## Original design and future directions

The following timings, limits and effects describe the original proposal. The implemented rules above take precedence.

## What the player sees

On a clear desert afternoon the far ridges disappear in order. A copper bank rises behind the last visible ridge. The wind catches grit at road level, the sun becomes a pale disc and the shadows soften. At the peak, the player can still place a road. When the wind drops, shafts of low light reach the ground through gaps in the dust. A surveyed foundation may be easier to excavate for the next shift.

At the edge of a dry forest the canopy shows its pale undersides before the first drops. A bolt forks into a single crown. The ground lights up, the trunk smokes, then thunder rolls in. Sometimes rain puts the fire out. If a crew saves the stand, the blackened trunk tells the story. If the fire takes hold, a small opening stays visible until young trees fill it.

Give each episode a readable approach, peak and aftermath. Share one wind direction across trees, grass, rain, dust and smoke. Make sound tell the story with changes in texture and distance. Keep quiet weather and long clear intervals. A spectacular sky does not always need an economic effect.

## Scope and order

| Slice | Conditions and locations | Visual signature | Player decision or result |
| --- | --- | --- | --- |
| 1 | Dust front in hot desert, cold desert and dry steppe | Rolling wall, wind streaks, low sun, suspended dust. Use finer grey dust in cold desert and ochre in hot desert. | Delay exposed quarrying and digging. During recovery, offer one brief excavation opportunity on an existing surveyed outline. |
| 1 | Thunderstorm in warm, clouded forest regions. Dry variant in savanna, dry forest, miombo, Mediterranean woodland and fynbos | Cloud light, local fork, reflected light, delayed thunder. Dry variants start with virga and isolated drops. | Rain can save a struck tree. A dry stand may need a crew diverted from logging. |
| 2 | Heat haze and dry wind in hot desert, savanna and steppe | Distant ground shimmer, dust devils, cooling blue shadows after sunset | Keep shimmer decorative. Use existing heat, soil and storage rules. Show which stocks need shelter. |
| 2 | Rain squall in rainforest, tropical conifer, flooded forest and wet-season savanna or miombo | Moving curtain of rain, roof spray, concentric ripples, dripping canopy and sunlit vapour | A short interruption to outdoor work can relieve drought or leave wet ground. Let soil and fields calculate the result. |
| 2 | Dawn fog in mangrove, flooded grassland, flooded forest and temperate rainforest | Shallow layers over wet ground, islands of canopy, slow lift in morning light | Delay fishing departures in dense fog. Use one visibility effect, keep other trades running. |
| 2 | Blowing snow in taiga, tundra, mountain meadow, cold desert and ice | Snow streaming across the ground under clearing skies, blue hollows, backlit ice crystals | Existing snowpack supplies drifting snow even after snowfall stops. Exposed work slows until visibility returns. |
| 3 | Rare clear polar nights, post-rain sun breaks, desert bloom after exceptional rain | Faint aurora, rainbow opposite the sun, small patches of flowers fading over days | Quiet rewards for watching the town. No compulsory bonuses, damage or alerts. |

These are regional preferences. Require actual conditions at the town. Use the existing seasonal moisture curve, including local winter rain and southern seasons. A cold desert can have dust or snow. An arid ice sheet must never produce dust. A mangrove key alone cannot prove the town is on a sea coast. Defer storm surge, flooding, landslides and settlement-wide fire spread until terrain, damage and recovery support them.

## What to keep and what to fix first

- Keep the 20 stable biome keys in `src/world/biomeCatalog.ts`, one site per town, and the large-scale moving climate in `src/sim/weather.ts`. Preserve the cloud cube for distant weather. Local fronts are drawn around the settlement. No planet-wide hazard grid.
- Unify the meanings of rain and heavy rain. The current local precipitation ceiling is 1.3 × (0.4 + 1) = 1.82 mm/h. The UI requires over 3 mm/h for a downpour, while work rules already use over 1 mm/h. Map the label to the shared gameplay sign first. Increasing all rain would change harvests. Keep high wind separate from electrical activity.
- A baseline probe of `weatherAt` sampled minute 0 through 46070 at 10-minute intervals for seeds 1–10, one 32-day year each. Coordinates follow `src/world/biomes.test.ts`, elevations are example inputs. Phase is 0.5 south of the equator and 0 elsewhere. These are game samples, not climate observations.

| Biome | Longitude, latitude, elevation (m) | Peak wind (m/s) | Peak precipitation (mm/h) |
| --- | --- | ---: | ---: |
| Desert | 13, 23, 200 | 12.57 | 0.00 |
| Cold desert | 104, 43.5, 1100 | 13.02 | 0.00 |
| Rainforest | -60, -3, 50 | 9.72 | 1.64 |
| Savanna | 34.8, -2.3, 600 | 10.16 | 1.44 |
| Tundra | 70, 70, 30 | 12.78 | 0.00 |

The existing 13 m/s storm threshold misses the sampled hot desert and wet tropics. Add a seeded local gust signal. Calibrate it by region. The existing moisture cutoff can prevent any precipitation. Before shipping drifting snow or desert bloom, measure the missing snow and rain windows. Where necessary allow rare bounded precipitation pulses with a separate seasonal water budget. Never spawn snowdrifts on bare ground.

## Simulation contract

Keep the dependency direction in [ARCHITECTURE.md](ARCHITECTURE.md). Use typed TypeScript definitions and pure functions. The worker owns outcomes. The engine receives numbers and positions. The UI owns text and icons. Suggested module names below are new.

1. **Sample.** Keep `weatherAt(site, t)` as the base signal. Derive local wind direction, gusts and convective potential from the site seed, place and game time. Use previous soil, snowpack and a fast surface moisture value for ignition. The surface dries faster than crop soil.
2. **Select episodes.** In `sim/phenomena/`, register a definition per phenomenon. Check hard gates, then weight by biome, season and signals. Roll starts per fixed game-time window using independent hashes of seed, stable phenomenon key, window and purpose. No dependence on registry order, FPS or camera. Break ties by stable key. Limit competing fronts to one at a time. Allow compatible accents such as lightning in rain and mist after rain. A cooldown and separate start/stop thresholds prevent flicker.
3. **Resolve once.** Output one local sample with wind vector, precipitation, visibility, dust, electrical activity and active phases. Feed actual precipitation and temperature to the existing accumulation code once per step. Rain pulses replace or increase the local rate before integration. No separate soil reward. Keep the climate spin-up free of incidents. Preserve the existing clock convention where work consumes the current sample before the next 10-minute step.
4. **Apply continuous effects.** Keep shared signs and exposure helpers in the leaf module `sim/weatherSigns.ts`, economy-wide rules in `sim/weatherEffects.ts`, individual workplace responses in `buildings/<id>/rules.ts`. For overlapping causes of poor visibility take the strongest restriction. Audit existing wind and heavy-rain factors before adding any loss. Report the actual final factor to the UI. No central comparisons of building template IDs.
5. **Resolve incidents.** A separate pure step consumes due strikes and advances active burns. Store persistent world changes separately from short-lived cues. Use a typed event with a stable ID, game minute, local coordinates and payload. The view and audio consume each live cue once. Retain active burns in snapshots even if several ticks pass between frames. Loading or catching up restores the current state without replaying old flash or thunder sequences.
6. **Present.** Map the sample in `view/engine/townWeather.ts` and `view/engine/weather.ts` to generic lighting, atmospheric extinction, particles and local emitters. Extend `ui/weatherModel.ts` and `ui/weatherSound.ts` with typed mappings. Derive forecast hints from the same upcoming episode, showing a time range and exposed jobs. Never promise a specific strike. Keep map labels, roads, selection and hazard markers readable.

### Example definition

Illustrative data for a first tuning pass. Durations are in 10-minute simulation ticks. At normal daytime speed, 6 ticks give 15 real seconds of warning. Allow a standing response order because nights and fast speeds compress this window.

```ts
const dustFront = {
  id: "dustFront",
  slot: "front",
  biomeWeights: { desert: 1, coldDesert: 0.65, steppe: 0.35 },
  eligible: dryExposedSnowFreeGround,
  strength: gustAndSurfaceDryness,
  ticks: { approach: 6, peak: [6, 12], clearing: 6, cooldown: 144 },
  channels: { dust: 1, visibilityLoss: 0.7 },
  onCleared: "exposeSurveyedOutline",
} satisfies PhenomenonDef
```

Give the desert bonus only to a valid, surveyed, unexcavated foundation in the town. Highlight its outline until the end of the next work shift. With no candidate, show the clearing sky alone. No fabricated finds, free research or automatic excavation.

Persist one offer as `{episodeId, foundationId, expiresAt}`. At the shared order step in `sim/digging.ts`, consume it atomically with creation of the matching site and discount that site's stored labour once, respecting the existing minimum. A street order benefits only the selected outline. Failed orders leave the offer intact. Reloading an accepted order restores its saved labour. Cancellation never reissues the offer. Test both order paths, expiry, cancellation and reload before and after acceptance.

To add a variant, reuse the existing channels, change its gates, weights, timing and presentation preset, then add a registry test. For a new phenomenon add its ID, definition, localized name, icon and sound/visual preset. Require complete keyed mappings at compile time. Add a new incident handler only for genuinely new world behaviour. Keep presets out of the worker. Avoid a scripting language or a generic event bus.

## A lightning strike from cloud to tree

1. Keep distant real-time flashes in `map/clouds/lightning.ts` decorative. Local ground strikes come from the simulation. Seed their timing within the storm. Choose a stable, sorted set of eligible forestry candidates at episode start, then recheck the selected spot at impact. Require confirmed woodland in saved terrain, a tree-bearing biome and clearance from roads, buildings, fields, clearings, depleted patches and other burns. Never rely on fallback work spots, newly streamed tiles or visible GPU instances. If none qualify, use a cloud flash.
2. Start with managed woods because `FieldPatch` currently requires a building owner. Reserve the spot during the incident. At approach, anchor one tree of a local species there and mask overlapping scatter. Keep position stable across zoom and tile reloads. Draw the bolt to the crown, ground light, a short ember glow, a column of smoke bent by the wind, and one delayed thunderclap from the same event. Fade the anchor into regrowth or back into the forest. No GPU readback.
3. A wet hit can steam and go out. Dry fuel can smoulder, ignite, then burn out. Recheck rain and suppression every tick. Default to automatic crew response when available. Allow the player to prioritise firefighting or continue logging. Charge actual diverted labour once. Give the player time to see the smoke and intervene. Cap the first version at one active fire per town and one damaged forest patch per storm. No house damage or chain spread.
4. On loss, create one depleted forestry patch without log yield. Reuse replanting, natural recovery and the forest mask. On rescue, release the reservation without depletion. Handle demolition and clearing during the incident explicitly. Release invalid targets, never damage a replacement building. Record the outcome and location once in the town chronicle. Later, extend to wild forest with explicit unowned patch support.

## Shipping checks

- **Persistence.** Parse and migrate active episodes, cooldowns, surface state, pending targets, burns, responses and timed opportunities in `sim/save.ts` and `sim/saveMigrations.ts`. Legacy towns keep their current soil and crops with no retroactive disasters. A missing site stays calm. Round-trip before impact, while burning and after recovery.
- **Repeatability.** Same town state and commands at the same game minute yield identical outcomes at all speeds, with camera away, weather hidden, audio muted and graphics quality changed. Test pause, skipped snapshots, target removal, wet suppression and repeated load. Test no duplicate losses or labour charges.
- **Climate and balance.** Run multi-year samples across the full catalog, both hemispheres and multiple seeds. Log episodes, time under restrictions, work hours, crop yield, patch recovery and fires per year. Start with 1–3 major dust fronts per suitable desert year and fewer than one damaging fire per typical forest year on average. Check severe outliers and run the existing pace scenarios before changing defaults.
- **Presentation.** Extend the DEV weather preview with phenomenon, phase, intensity and wind direction. Keep it visual only. Use separate seeded simulation fixtures for consequences. Compare horizon, town and resident views at dawn, noon and night. Blend distant haze into near particles, cap emitters, reuse buffers and scale particle density by quality. Compare CPU/GPU frame times against the same camera path without effects. Reduced motion suppresses flashes and distortion. Muting effects preserves all gameplay cues in the UI.
- **Delivery.** First unify thresholds and add sampling tests. Then ship the dust front end to end. Next add the thunderstorm and forestry incident. Expand to wet and cold climates after checking water balance. Add rare scenic events last. For each slice run focused tests, boundary tests, type-check, full tests and build.
