# Offline Sculta Assets

Static, fixed-footprint 3D assets (wells, shelters, props, vehicles) are authored offline in
[Sculta](https://github.com/wrong-nebula/sculta) (`GPL-3.0-or-later`), exported to `.glb`, and baked into plain
zero-dependency TypeScript geometry modules under `src/map/scultaAssets/<group>.ts`.

**License & bundle rule:** Never add `sculta-3d` to `package.json` or bundle `sculta.wasm`, `.glb`, or `.sculta` files
into `src/` or `dist/`. Only the baked plain-number arrays in `src/map/scultaAssets/*.ts` enter the app bundle.

## Verified Sculta CLI

Official release `v0.5.1` (`sculta-windows-x86_64.zip`, verified against `sculta-windows-x86_64.sha256`):

- Native binary (preferred, ~0.3 ms eval):
  `%LOCALAPPDATA%\sculta\bin\sculta.exe`
  (`C:\Users\avech\AppData\Local\sculta\bin\sculta.exe`)
- SHA-256 of `sculta-windows-x86_64.zip`:
  `34cb428eb7bfc8f0e9391e2efd12511395beeaa3183711d9cf2ead05947faf47`
- Fallback if native binary is not installed:
  `npx -y sculta-3d` (`0.5.1` on npm)

Export and verify an assembly (note `--scene` so ALL named parts export, not just the last assignment):

```powershell
$sc = "$env:LOCALAPPDATA\sculta\bin\sculta.exe"
& $sc eval --strict --critique --scene --out assets/sculta/<group>/out/<id>.glb --render <preview>.png assets/sculta/<group>/<id>.sculta
```

If `--critique` prints no `lint[...]` lines, lint is already clean (`0` findings). Run `& $sc spec` or
`& $sc spec --topic scene|patterns|uv|deform|curves` for full syntax reference.

## Baking to TypeScript

```powershell
# Bake all assets in assets/sculta/<group>/out/*.glb (or assets/sculta/<group>/*.glb)
# into src/map/scultaAssets/<group>.ts
node scripts/bake-sculta.mjs --group <group>

# Explicit file(s) and options
node scripts/bake-sculta.mjs path/to/asset.glb --group props --out src/map/scultaAssets/props.ts
node scripts/bake-sculta.mjs --group wells --decimals 4 --color-decimals 4 --y-up --color-space linear
node scripts/bake-sculta.mjs --group wells --dry-run
```

`bake-sculta.mjs` loads `parseGlbModel()` and `auditModelConnectivity()` from the live repository via `esbuild` in
memory, rounds vertex coordinates/normals/colors deterministically, audits the **post-rounding** mesh for floating
components, and exits non-zero (code `3`) if any component is floating (`--allow-floating` is diagnostic only).

Generated modules export:
- `buildBakedModel(data, opts?)` — creates a fresh mutable `Model` with optional `scale`/`scaleX`/`scaleY`/`scaleZ`, `yaw`, `dx`/`dy`/`dz`, `tint`, `pattern`.
- `<UPPER_STEM>_DATA` — compact baked geometry per `.glb` file.
- `<GROUP>_MODEL_DATA`, `<Group>ModelId`, and `build<Group>Model(id, opts?)`.

## Axes, Units & Colour Conventions

- **Scale:** `1.0 = 1 m` everywhere (`--unit m`, Sculta default).
- **Axes:** Sculta models are right-handed **Z-up** (`z = 0` is ground). Sculta exports glTF 2.0 **Y-up** (`sculta_yup: true`). `parseGlbModel(..., { yUpToZUp: true })` converts back to Rebirth **Z-up** (`x` east, `y` north, `z` up).
- **Colours:** `mat(name, color=(r, g, b), roughness=...)` takes **sRGB floats in `0..1`** (NOT hex strings). Sculta converts them to **linear** `baseColorFactor` in glTF 2.0, and `parseGlbModel(..., { colorSpace: "linear" })` converts them back to exact sRGB `0..1` vertex colours. Note: when `COLOR_0` (`vcolor(...)`) is present, `parseGlbModel` uses `COLOR_0` *instead of* `baseColorFactor` (it does not multiply them).
- **Shading:** Use `| flat()` (per part or bare `flat()` at top of file) for crisp low-poly architectural facets.
- **Primitives & grounding:** `box(sx, sy, sz)` is centred at `(0, 0, 0)` — seat it on the ground with `| align_z0(0)` (or `z0=0`).
- **Assertions:**
  - `assert grounded(base, z=0)` checks a part touches `z = 0`.
  - `assert connected()` (no arguments!) checks the whole scene graph is connected.
  - `assert connected(part)` checks a single mesh; passing a list `connected([a, b])` or two args `connected(a, b)` is a type error (`[part]` in `sculta spec` means optional single arg).
  - `assert clearance(a, b) <= 0.001` checks pairwise contact.
- **Multi-part scenes:** Always pass `--scene`; without it, Sculta exports only the last-modified named part. Prefix temporary/helper meshes with `_` so they stay out of the export.
