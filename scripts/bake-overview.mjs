// Regenerate the z0 globe with the production bake workers. Drape uses OSM data from OpenFreeMap,
// in the OpenMapTiles schema, and the game's biome map. Heights use AWS Open Data Terrarium tiles.
// Usage: node scripts/bake-overview.mjs [output path]
// Set CHROME_PATH if Chrome is not in its default Windows location or on PATH.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { createServer as createVite } from "vite";

const output = process.argv[2] ?? new URL("../src/engine/bake/overview.pack", import.meta.url);
const rootBytes = 12 + (258 ** 2 + 16 ** 2 * 2 + 2) * 4 + 256 ** 2 * 5 + 16 ** 2 * 5 * 4;
const chrome = process.env.CHROME_PATH ?? (process.platform === "win32"
  ? join(process.env.ProgramFiles ?? "C:\\Program Files", "Google/Chrome/Application/chrome.exe")
  : "google-chrome");

// The small harness is served only while baking. It runs the production worker modules in Chrome so the
// rasterized land and water masks use OffscreenCanvas, just as they do in the game.
async function bake() {
  const { loadBiomeMap } = await import("/src/world/biomeMap.ts");
  await loadBiomeMap(); // A failed map would silently give the drape worker its fallback colour.

  async function loadRoot(path) {
    const worker = new Worker(path, { type: "module" });
    try {
      return await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => {
          if (data.ok) resolve(data);
          else reject(new Error(`${path} 0/0/0: ${data.error}`));
        };
        worker.onerror = ({ message }) => reject(new Error(`Cannot run ${path}: ${message}`));
        worker.postMessage({ type: "load", id: 1, z: 0, x: 0, y: 0 });
      });
    } finally {
      worker.terminate();
    }
  }

  const [h, d] = await Promise.all([
    loadRoot("/src/engine/bake/demWorker.ts"),
    loadRoot("/src/engine/bake/drapeWorker.ts"),
  ]);
  // RBO1 header, one z0/x0/y0 tile with both products. Floats sent by the workers are little-endian.
  const header = new Uint8Array(12);
  header.set(new TextEncoder().encode("RBO1"));
  new DataView(header.buffer).setUint32(4, 1, true);
  header[11] = 3;
  const body = new Blob([header, h.heights, h.blocks, Float32Array.of(h.min, h.max), d.rgba, d.cover, d.blocks]);
  await fetch("/__overview_result", { method: "POST", body });
}

const temp = await mkdtemp(join(tmpdir(), "rebirth-overview-"));
let browser;
let server;
let vite;
try {
  vite = await createVite({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    cacheDir: join(temp, "vite"),
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { include: ["@mapbox/vector-tile", "pbf"], noDiscovery: true },
  });
  let deliver;
  const result = new Promise((resolve) => { deliver = resolve; });
  server = createServer(async (req, res) => {
    if (req.url === "/__overview") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><script type="module">
        (${bake})().catch(error => fetch("/__overview_error", { method: "POST", body: String(error) }));
      </script>`);
    } else if (req.method === "POST" && (req.url === "/__overview_result" || req.url === "/__overview_error")) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      res.end();
      deliver({ data: Buffer.concat(chunks), error: req.url === "/__overview_error" });
    } else vite.middlewares(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = spawn(chrome, [
    "--headless=new", `--user-data-dir=${join(temp, "chrome")}`,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    `http://127.0.0.1:${server.address().port}/__overview`,
  ], { stdio: "ignore", windowsHide: true });
  const timeout = AbortSignal.timeout(90_000);
  const { data, error } = await Promise.race([
    result,
    once(browser, "exit", { signal: timeout }).then(([code]) => { throw new Error(`Chrome exited (${code})`); }),
  ]);
  if (error) throw new Error(data.toString());
  if (data.length !== rootBytes || data.toString("ascii", 0, 4) !== "RBO1") {
    throw new Error(`Unexpected root tile payload: ${data.length} bytes`);
  }
  const compressed = gzipSync(data, { level: 9 });
  await writeFile(output, compressed);
  console.log(`Overview z0: ${(compressed.length / 1024).toFixed(1)} KiB gzip`);
} finally {
  if (browser?.pid && browser.exitCode === null) {
    const closed = once(browser, "exit");
    browser.kill();
    await closed;
  }
  server?.close();
  await vite?.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(console.warn);
}
