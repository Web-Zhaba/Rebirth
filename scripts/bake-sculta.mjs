#!/usr/bin/env node
// Bakes offline Sculta-exported .glb assets into a compact, deterministic, zero-dependency TypeScript module.
// Runs parseGlbModel() and auditModelConnectivity() from the live repo via esbuild (in memory).
//
// Usage:
//   node scripts/bake-sculta.mjs --group <name> [options]
//   node scripts/bake-sculta.mjs <input.glb> [more.glb ...] [--group <name>] [--out <file.ts>] [options]
//
// Options:
//   --group <name>         Group name (reads assets/sculta/<name>/out/*.glb or assets/sculta/<name>/*.glb; writes src/map/scultaAssets/<name>.ts)
//   --dir <path>           Override input directory scanned for *.glb files
//   --out <path.ts>        Override output TypeScript file path
//   --name <stem>          Override stem key when baking a single <input.glb>
//   --y-up / --no-y-up     glTF Y-up -> Rebirth Z-up conversion (default: true)
//   --color-space <mode>   "linear" | "srgb" (default: "linear")
//   --scale <num>          Uniform scale multiplier (default: 1)
//   --yaw <rad>            Yaw rotation around Z axis in radians (default: 0)
//   --seat-on-ground       Shift lowest vertex to z = 0 (default: false)
//   --center-xy            Center X/Y bounding box at (0, 0) (default: false)
//   --pattern <int>        Facade pattern code written to vertices (default: 0)
//   --default-color r,g,b  Fallback sRGB colour 0..1 when primitive has no colour
//   --decimals <int>       Decimal places for positions & normals (default: 4)
//   --color-decimals <int> Decimal places for vertex colours (default: 4)
//   --audit-tol <num>      Connectivity gap tolerance in metres (default: 0.08)
//   --ground-tol <num>     Ground contact z tolerance in metres (default: 0.06)
//   --allow-floating       Diagnostic override: warn instead of failing on floating components
//   --dry-run              Parse and audit only; do not write output file

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function die(msg, code = 1) {
  console.error(`bake-sculta: ${msg}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = {
    inputs: [],
    group: null,
    dir: null,
    out: null,
    name: null,
    yUpToZUp: true,
    colorSpace: "linear",
    scale: 1,
    yaw: 0,
    seatOnGround: false,
    centerXY: false,
    pattern: 0,
    defaultColor: null,
    decimals: 4,
    colorDecimals: 4,
    auditTol: 0.08,
    groundTol: 0.06,
    allowFloating: false,
    dryRun: false,
  };

  const num = (flag, raw) => {
    const v = Number(raw);
    if (!Number.isFinite(v)) die(`invalid numeric value for ${flag}: ${raw}`, 2);
    return v;
  };
  const next = (i, flag) => {
    if (i + 1 >= argv.length) die(`missing value for ${flag}`, 2);
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n\n")[0].replace(/^#!.*\n/, ""));
      process.exit(0);
    } else if (a === "--group") opts.group = next(i++, a);
    else if (a === "--dir") opts.dir = next(i++, a);
    else if (a === "--out" || a === "-o") opts.out = next(i++, a);
    else if (a === "--name") opts.name = next(i++, a);
    else if (a === "--y-up") opts.yUpToZUp = true;
    else if (a === "--no-y-up") opts.yUpToZUp = false;
    else if (a === "--color-space") {
      const mode = next(i++, a);
      if (mode !== "linear" && mode !== "srgb") die(`--color-space must be "linear" or "srgb", got "${mode}"`, 2);
      opts.colorSpace = mode;
    } else if (a === "--scale") opts.scale = num(a, next(i++, a));
    else if (a === "--yaw") opts.yaw = num(a, next(i++, a));
    else if (a === "--seat-on-ground") opts.seatOnGround = true;
    else if (a === "--center-xy") opts.centerXY = true;
    else if (a === "--pattern") opts.pattern = Math.trunc(num(a, next(i++, a)));
    else if (a === "--default-color") {
      const parts = next(i++, a).split(",").map(Number);
      if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) {
        die(`--default-color expects r,g,b floats in 0..1`, 2);
      }
      opts.defaultColor = parts;
    } else if (a === "--decimals") opts.decimals = Math.max(1, Math.min(8, Math.trunc(num(a, next(i++, a)))));
    else if (a === "--color-decimals") opts.colorDecimals = Math.max(1, Math.min(8, Math.trunc(num(a, next(i++, a)))));
    else if (a === "--audit-tol") opts.auditTol = num(a, next(i++, a));
    else if (a === "--ground-tol") opts.groundTol = num(a, next(i++, a));
    else if (a === "--allow-floating") opts.allowFloating = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a.startsWith("-")) die(`unknown flag: ${a}`, 2);
    else opts.inputs.push(a);
  }

  return opts;
}

function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function listGlbs(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".glb"))
    .sort(asciiCompare)
    .map((f) => path.join(dir, f));
}

function toUpperIdent(raw) {
  let s = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  if (!s) s = "ASSET";
  if (/^[0-9]/.test(s)) s = `_${s}`;
  return s;
}

function toPascalIdent(raw) {
  const s = raw
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
  if (!s) return "Asset";
  return /^[0-9]/.test(s) ? `_${s}` : s;
}

function roundNum(v, decimals) {
  const f = 10 ** decimals;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) || r === 0 ? 0 : r;
}

function fmtNum(v) {
  if (v === 0) return "0";
  return String(v);
}

function formatArrayLines(values, perLine = 18, indent = "  ") {
  if (!values.length) return "[]";
  const lines = [];
  for (let i = 0; i < values.length; i += perLine) {
    lines.push(`${indent}${values.slice(i, i + perLine).map(fmtNum).join(",")},`);
  }
  return `[\n${lines.join("\n")}\n]`;
}

function isUniformFacade(facade) {
  if (facade.length === 0) return 0;
  const pat = facade[3];
  for (let i = 0; i < facade.length; i += 4) {
    if (facade[i] !== 0 || facade[i + 1] !== 0 || facade[i + 2] !== 0 || facade[i + 3] !== pat) {
      return null;
    }
  }
  return pat;
}

function computeBounds(positions) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (z < z0) z0 = z;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
    if (z > z1) z1 = z;
  }
  if (!Number.isFinite(x0)) return [0, 0, 0, 0, 0, 0];
  return [x0, y0, z0, x1, y1, z1];
}

async function loadRepoHelpers() {
  const entry = [
    `export { parseGlbModel } from "./src/map/glbModel.ts";`,
    `export { auditModelConnectivity } from "./src/map/meshAudit.ts";`,
  ].join("\n");

  const result = await build({
    stdin: {
      contents: entry,
      resolveDir: REPO_ROOT,
      loader: "ts",
      sourcefile: "bake-sculta-entry.ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    write: false,
    logLevel: "silent",
  });

  const code = result.outputFiles[0].text;
  const url = `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;
  return import(url);
}

function resolveInputs(opts) {
  if (opts.name && opts.inputs.length !== 1) {
    die(`--name can only be used with a single <input.glb>`, 2);
  }

  let files = [];
  if (opts.inputs.length > 0) {
    files = opts.inputs.map((p) => path.resolve(p));
    for (const f of files) {
      if (!fs.existsSync(f)) die(`input file not found: ${f}`);
    }
  } else if (opts.dir) {
    const dir = path.resolve(opts.dir);
    files = listGlbs(dir);
    if (!files.length) die(`no .glb files found in ${dir}`);
  } else if (opts.group) {
    const groupDir = path.join(REPO_ROOT, "assets", "sculta", opts.group);
    const outDir = path.join(groupDir, "out");
    const outGlbs = listGlbs(outDir);
    const rootGlbs = listGlbs(groupDir);
    const seen = new Map();
    for (const f of [...outGlbs, ...rootGlbs]) {
      const stem = path.basename(f, path.extname(f));
      if (seen.has(stem)) {
        die(`duplicate .glb stem "${stem}" found at:\n  ${seen.get(stem)}\n  ${f}`);
      }
      seen.set(stem, f);
    }
    files = [...seen.entries()].sort(([a], [b]) => asciiCompare(a, b)).map(([, f]) => f);
    if (!files.length) {
      die(`no .glb files found in ${outDir} or ${groupDir}`);
    }
  } else {
    die(`specify --group <name>, --dir <path>, or one or more <input.glb> paths`, 2);
  }

  let group = opts.group;
  if (!group) {
    if (opts.out) {
      group = path.basename(opts.out, path.extname(opts.out));
    } else if (files.length === 1) {
      const rel = path.relative(path.join(REPO_ROOT, "assets", "sculta"), files[0]);
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
        group = rel.split(path.sep)[0];
      } else {
        group = path.basename(files[0], path.extname(files[0]));
      }
    } else {
      die(`--group <name> (or --out <file.ts>) is required when passing multiple .glb files`, 2);
    }
  }

  const outPath = opts.out
    ? path.resolve(opts.out)
    : path.join(REPO_ROOT, "src", "map", "scultaAssets", `${group}.ts`);

  const entries = files
    .map((file) => ({
      file,
      stem: opts.name ?? path.basename(file, path.extname(file)),
    }))
    .sort((a, b) => asciiCompare(a.stem, b.stem));

  const seenStems = new Set();
  const seenIdents = new Set();
  for (const e of entries) {
    if (seenStems.has(e.stem)) die(`duplicate asset stem "${e.stem}"`);
    seenStems.add(e.stem);
    const ident = `${toUpperIdent(e.stem)}_DATA`;
    if (seenIdents.has(ident)) die(`identifier collision "${ident}" (stem "${e.stem}")`);
    seenIdents.add(ident);
    e.ident = ident;
  }

  return { group, outPath, entries };
}

function modelGeoImportPath(outPath) {
  const target = path.join(REPO_ROOT, "src", "map", "modelGeometry");
  let rel = path.relative(path.dirname(outPath), target).replace(/\\/g, "/");
  if (!rel.startsWith(".") && !path.isAbsolute(rel)) rel = `./${rel}`;
  return rel;
}

function emitModule({ group, outPath, records, glbOpts }) {
  const groupUpper = toUpperIdent(group);
  const groupPascal = toPascalIdent(group);
  const importPath = modelGeoImportPath(outPath);

  const lines = [];
  lines.push(`// Auto-generated by scripts/bake-sculta.mjs for group "${group}". Do not edit by hand.`);
  lines.push(`// Source .sculta assets are authored offline; runtime uses zero external dependencies.`);
  lines.push(
    `// parseGlbModel opts: yUpToZUp=${glbOpts.yUpToZUp}, colorSpace="${glbOpts.colorSpace}", scale=${glbOpts.scale}, yaw=${glbOpts.yaw}, seatOnGround=${glbOpts.seatOnGround}, centerXY=${glbOpts.centerXY}, pattern=${glbOpts.pattern}`,
  );
  lines.push(`import type { Model } from "${importPath}";`);
  lines.push(``);
  lines.push(`export interface BakedModelData {`);
  lines.push(`  readonly positions: readonly number[];`);
  lines.push(`  readonly normals: readonly number[];`);
  lines.push(`  readonly colors: readonly number[];`);
  lines.push(`  readonly indices: readonly number[];`);
  lines.push(`  readonly pattern?: number;`);
  lines.push(`  readonly facade?: readonly number[];`);
  lines.push(`}`);
  lines.push(``);
  lines.push(`export interface BakedModelOptions {`);
  lines.push(`  readonly scale?: number;`);
  lines.push(`  readonly scaleX?: number;`);
  lines.push(`  readonly scaleY?: number;`);
  lines.push(`  readonly scaleZ?: number;`);
  lines.push(`  readonly yaw?: number;`);
  lines.push(`  readonly dx?: number;`);
  lines.push(`  readonly dy?: number;`);
  lines.push(`  readonly dz?: number;`);
  lines.push(`  readonly tint?: readonly [number, number, number];`);
  lines.push(`  readonly pattern?: number;`);
  lines.push(`}`);
  lines.push(``);
  lines.push(`/** Instantiates a fresh mutable Rebirth Model from compact baked geometry data. */`);
  lines.push(`export function buildBakedModel(data: BakedModelData, opts: BakedModelOptions = {}): Model {`);
  lines.push(`  const vCount = data.positions.length / 3;`);
  lines.push(`  const uScale = opts.scale ?? 1;`);
  lines.push(`  const sx = opts.scaleX ?? uScale;`);
  lines.push(`  const sy = opts.scaleY ?? uScale;`);
  lines.push(`  const sz = opts.scaleZ ?? uScale;`);
  lines.push(`  const yaw = opts.yaw ?? 0;`);
  lines.push(`  const dx = opts.dx ?? 0;`);
  lines.push(`  const dy = opts.dy ?? 0;`);
  lines.push(`  const dz = opts.dz ?? 0;`);
  lines.push(`  const cosY = Math.cos(yaw);`);
  lines.push(`  const sinY = Math.sin(yaw);`);
  lines.push(`  const isx = Math.abs(sx) > 1e-9 ? 1 / sx : 1;`);
  lines.push(`  const isy = Math.abs(sy) > 1e-9 ? 1 / sy : 1;`);
  lines.push(`  const isz = Math.abs(sz) > 1e-9 ? 1 / sz : 1;`);
  lines.push(`  const hasTransform = sx !== 1 || sy !== 1 || sz !== 1 || yaw !== 0 || dx !== 0 || dy !== 0 || dz !== 0;`);
  lines.push(`  const tint = opts.tint;`);
  lines.push(`  const pat = opts.pattern ?? data.pattern ?? 0;`);
  lines.push(``);
  lines.push(`  const positions: number[] = new Array(data.positions.length);`);
  lines.push(`  const normals: number[] = new Array(data.normals.length);`);
  lines.push(`  const colors: number[] = new Array(data.colors.length);`);
  lines.push(`  const facade: number[] = new Array(vCount * 4);`);
  lines.push(`  const indices: number[] = new Array(data.indices.length);`);
  lines.push(``);
  lines.push(`  if (hasTransform) {`);
  lines.push(`    for (let i = 0; i < data.positions.length; i += 3) {`);
  lines.push(`      const px = data.positions[i] * sx;`);
  lines.push(`      const py = data.positions[i + 1] * sy;`);
  lines.push(`      const pz = data.positions[i + 2] * sz;`);
  lines.push(`      positions[i] = px * cosY - py * sinY + dx;`);
  lines.push(`      positions[i + 1] = px * sinY + py * cosY + dy;`);
  lines.push(`      positions[i + 2] = pz + dz;`);
  lines.push(`      const nx0 = data.normals[i] * isx;`);
  lines.push(`      const ny0 = data.normals[i + 1] * isy;`);
  lines.push(`      const nz0 = data.normals[i + 2] * isz;`);
  lines.push(`      const rx = nx0 * cosY - ny0 * sinY;`);
  lines.push(`      const ry = nx0 * sinY + ny0 * cosY;`);
  lines.push(`      const l = Math.hypot(rx, ry, nz0) || 1;`);
  lines.push(`      normals[i] = rx / l;`);
  lines.push(`      normals[i + 1] = ry / l;`);
  lines.push(`      normals[i + 2] = nz0 / l;`);
  lines.push(`    }`);
  lines.push(`  } else {`);
  lines.push(`    for (let i = 0; i < data.positions.length; i++) {`);
  lines.push(`      positions[i] = data.positions[i];`);
  lines.push(`      normals[i] = data.normals[i];`);
  lines.push(`    }`);
  lines.push(`  }`);
  lines.push(``);
  lines.push(`  if (tint) {`);
  lines.push(`    const [tr, tg, tb] = tint;`);
  lines.push(`    for (let i = 0; i < data.colors.length; i += 3) {`);
  lines.push(`      colors[i] = Math.min(1, Math.max(0, data.colors[i] * tr));`);
  lines.push(`      colors[i + 1] = Math.min(1, Math.max(0, data.colors[i + 1] * tg));`);
  lines.push(`      colors[i + 2] = Math.min(1, Math.max(0, data.colors[i + 2] * tb));`);
  lines.push(`    }`);
  lines.push(`  } else {`);
  lines.push(`    for (let i = 0; i < data.colors.length; i++) colors[i] = data.colors[i];`);
  lines.push(`  }`);
  lines.push(``);
  lines.push(`  if (data.facade && opts.pattern === undefined) {`);
  lines.push(`    for (let i = 0; i < data.facade.length; i++) facade[i] = data.facade[i];`);
  lines.push(`  } else {`);
  lines.push(`    for (let i = 0; i < vCount; i++) {`);
  lines.push(`      const o = i * 4;`);
  lines.push(`      facade[o] = 0;`);
  lines.push(`      facade[o + 1] = 0;`);
  lines.push(`      facade[o + 2] = 0;`);
  lines.push(`      facade[o + 3] = pat;`);
  lines.push(`    }`);
  lines.push(`  }`);
  lines.push(``);
  lines.push(`  for (let i = 0; i < data.indices.length; i++) indices[i] = data.indices[i];`);
  lines.push(`  return { positions, normals, colors, facade, indices };`);
  lines.push(`}`);
  lines.push(``);

  for (const r of records) {
    const b = r.bounds.map((v) => v.toFixed(3));
    lines.push(
      `// ${r.stem}: ${r.verts} verts, ${r.tris} tris, bbox=[${b[0]}..${b[3]}, ${b[1]}..${b[4]}, ${b[2]}..${b[5]}]`,
    );
    lines.push(`export const ${r.ident}: BakedModelData = {`);
    lines.push(`  positions: ${formatArrayLines(r.positions, 18, "    ").replace(/\n\]$/, "\n  ]")},`);
    lines.push(`  normals: ${formatArrayLines(r.normals, 18, "    ").replace(/\n\]$/, "\n  ]")},`);
    lines.push(`  colors: ${formatArrayLines(r.colors, 18, "    ").replace(/\n\]$/, "\n  ]")},`);
    lines.push(`  indices: ${formatArrayLines(r.indices, 24, "    ").replace(/\n\]$/, "\n  ]")},`);
    if (r.uniformPattern !== null) {
      lines.push(`  pattern: ${r.uniformPattern},`);
    } else {
      lines.push(`  facade: ${formatArrayLines(r.facade, 20, "    ").replace(/\n\]$/, "\n  ]")},`);
    }
    lines.push(`};`);
    lines.push(``);
  }

  lines.push(`export const ${groupUpper}_MODEL_DATA = {`);
  for (const r of records) {
    const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(r.stem) ? r.stem : JSON.stringify(r.stem);
    lines.push(`  ${key}: ${r.ident},`);
  }
  lines.push(`} as const satisfies Record<string, BakedModelData>;`);
  lines.push(``);
  lines.push(`export type ${groupPascal}ModelId = keyof typeof ${groupUpper}_MODEL_DATA;`);
  lines.push(``);
  lines.push(`export function build${groupPascal}Model(id: ${groupPascal}ModelId, opts?: BakedModelOptions): Model {`);
  lines.push(`  return buildBakedModel(${groupUpper}_MODEL_DATA[id], opts);`);
  lines.push(`}`);
  lines.push(``);

  return lines.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { group, outPath, entries } = resolveInputs(opts);
  const { parseGlbModel, auditModelConnectivity } = await loadRepoHelpers();

  const glbOpts = {
    yUpToZUp: opts.yUpToZUp,
    colorSpace: opts.colorSpace,
    scale: opts.scale,
    yaw: opts.yaw,
    seatOnGround: opts.seatOnGround,
    centerXY: opts.centerXY,
    pattern: opts.pattern,
    ...(opts.defaultColor ? { defaultColor: opts.defaultColor } : {}),
  };

  const records = [];
  let floatingFailures = 0;

  for (const e of entries) {
    const bytes = fs.readFileSync(e.file);
    const model = parseGlbModel(bytes, glbOpts);
    const positions = model.positions.map((v) => roundNum(v, opts.decimals));
    const normals = model.normals.map((v) => roundNum(v, opts.decimals));
    const colors = model.colors.map((v) => roundNum(v, opts.colorDecimals));
    const facade = model.facade.map((v) => roundNum(v, opts.decimals));
    const indices = model.indices.slice();
    const rounded = { positions, normals, colors, facade, indices };

    const report = auditModelConnectivity(rounded, {
      tolerance: opts.auditTol,
      groundTolerance: opts.groundTol,
    });
    const verts = positions.length / 3;
    const tris = Math.floor(indices.length / 3);
    const bounds = computeBounds(positions);
    const status = report.floating.length === 0 ? "ok" : `FLOATING=${report.floating.length}`;
    console.log(
      `  ${e.stem.padEnd(18)} V=${String(verts).padStart(4)} T=${String(tris).padStart(4)} comps=${report.components.length} ${status} z=[${bounds[2].toFixed(3)}..${bounds[5].toFixed(3)}]`,
    );

    if (report.floating.length > 0) {
      for (const fc of report.floating) {
        console.error(
          `    floating in ${e.stem}: tris=${fc.triCount} x=[${fc.min[0].toFixed(3)},${fc.max[0].toFixed(3)}] y=[${fc.min[1].toFixed(3)},${fc.max[1].toFixed(3)}] z=[${fc.min[2].toFixed(3)},${fc.max[2].toFixed(3)}]`,
        );
      }
      floatingFailures += report.floating.length;
    }

    const uniformPattern = isUniformFacade(facade);
    records.push({
      stem: e.stem,
      ident: e.ident,
      verts,
      tris,
      bounds,
      positions,
      normals,
      colors,
      facade,
      uniformPattern,
      indices,
    });
  }

  if (floatingFailures > 0 && !opts.allowFloating) {
    die(`${floatingFailures} floating component(s) detected by auditModelConnectivity() (use --allow-floating only for diagnostics)`, 3);
  }

  if (opts.dryRun) {
    console.log(`bake-sculta: dry-run complete (${records.length} asset(s), group="${group}")`);
    return;
  }

  const ts = emitModule({ group, outPath, records, glbOpts });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, ts, "utf8");
  const kb = (Buffer.byteLength(ts, "utf8") / 1024).toFixed(1);
  console.log(`bake-sculta: wrote ${path.relative(REPO_ROOT, outPath)} (${records.length} asset(s), ${kb} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
