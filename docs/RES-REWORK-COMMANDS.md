# Resource command boundary (worker, V5)

Call `stageResourceCommand(resources, sim, cmd, options)` before legacy commands on the canonical local settlement. Typed replies:

* `{handled:false}`: the listed non-economic command can run normally (session identity / first-person switch belong to the session). Other admin commands do **not** fall through.
* `{handled:true,ok:false,reason}`: do not save or publish; no partial debit, pending family, owner evacuation or resident transfer.
* On success replace both `resources` and `sim`, preserve optional `ids/roads/roadHouses/detail/unchanged`. The transient aggregate `sim.stock` is read-only and `stores` is empty. Neither is serialized. Never use a V4 save/parser/inventory as a state bridge. Dispatch D's V5 trade/recall explicitly; old scalar trade commands refuse.

## Exact actions

`resourceGear` takes the UI GearOp item/state/quality, validates the residents and available unreserved source. Issue/return split across actual rooms, transfer and equip keep counted service. Legacy operations can select a single unambiguous exact batch only; there is no generic food or tool subtype created to satisfy a request.

`resourceWork` takes id, recipeId, quality, mode. Special recipe IDs `@install`, `@service`, `@wire` physically move equipment or spend parts. Generator settings use existing B recipes; use the local clock to generate power. `resourceResearch` and legacy research actions use the I–V knowledge queue. Read projections: `resourceBagRead(t,s,id)`, `resourceWorkRead(t,s,id)`, `resourceTechRead(t,s)`. Work choices show base hours before local weather/haul and one eligible input variant per group, not a simultaneous bill for every substitute.

`callSettlers` charges a real food basket plus 10 household goods (arrival still needs a free house); museum rail salvage is one 100 kg iron batch, not five generic tools. A rejected or repeated find cannot pay. Demolition / road reconcile evacuates every disappearing store and dismantles installed machinery; blocked capacity or an open reservation leaves the whole command unchanged.

First-person options: pass `firstPersonEnabled`, and the same optional `materialFor,stamp` as the cultural construction clock. Without a survey manual building demands its exact legacy physical structural bill; no free wood is imputed on bare ground. Work uses actual field patches/season, source-specific fish/grain/produce/wood; meals, gifts and cold hearths pay. Wildlife collection credits only accepted meat and derives hides from that accepted amount. In `stepSleep(t,s)`, advance exactly one normal campaign tick and return both states; stage advanced world events until the outer command succeeds. `stepFirstPerson` is read-only with respect to stock and runs normally on the projected local frame.

## Verification

Focused tests use actual commands and simulated towns. They cover reservations, rollback, sparse bags with quality/service, family supplies and RNG preservation, real partial carcass pickup, controlled fisher and site depletion, food sharing/eating, archaeology, hardware, technology and hand-built material charging. No personal save, browser store or dev branch is involved. Release/browser acceptance remains a separate gate.
