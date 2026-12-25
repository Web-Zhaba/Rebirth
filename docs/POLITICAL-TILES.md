# Compact political atlas (v2, historical)

**Superseded by [continuous terrain-aware political geometry v3](POLITICAL-TERRITORY-V3.md).**

The fixed 19 faction identities, 57 town sites, starting funds, independent villages and save version remain unchanged. The earlier continental envelopes are kept only as part of the original geographic canon. They no longer assign political influence.

`python scripts/bake-polities.py` needs NumPy and Pillow. It reads only the existing pinned Natural Earth land/lake mask, Rebirth biome raster (RESOLVE CC BY 4.0), and canonical town anchors. No new downloads or modern country borders. The baker uses tier-specific catchments (capital 112–145 km, satellite 66–94 km), gently varying directional reach, land connectivity and climate exclusions. The severe climates have only small existing-town enclaves (12 km reach) rather than blanket territorial claims. The political tile step is 0.01° (~1.1 km at the equator), with 0.05° source coast resolution. Dates, player origins and weather do not change the base. Old physical restrictions and actual small-scale site surveys remain independent of political neutrality.

The bake contains 331 occupied 1° tiles, 100 × 100 bytes each before RLE; the checked-in JSON is 122,607 bytes, SHA-256 payload digest `bb20e9367cf228b555298e9c5145870811683bac20dd6cf543cf64398be61771`. Latitude-weighted area of the base spheres decreased from about 106.57 million km² (legacy raster, clipped to fine land mask) to 1.025 million km², ~99% smaller. No giant Eurasian or desert claims. This is a deliberately compact gameplay model, not an assertion of historical or legal sovereignty.

The worker point query, UI picking, and GPU map read the same RLE tiles. The view assembles an integer texture of occupied 1° chunks, plus a small world lookup texture. Local saved administration patches override the base on the same integer grid; the renderer never invents ownership. Boundaries are made legible in screen space, while ownership is exact per political tile. A different faction clicked during founding changes the sponsor; neutral land keeps the sponsor. The actual founding worker still rejects foreign control, foreign sphere, contested, occupied, invalid or physically ineligible sites.

Older V5 saves are structurally validated as before, and the derived sparse territory cache is recomputed from their saved settlements on restore. This prevents old continental claims from lingering without changing identity, owner, population, city position, goods, funds or save namespace.
