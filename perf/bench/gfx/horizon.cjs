// Optional local benchmark. Start npm run dev -- --host 127.0.0.1, then run from the project root:
// npm install --prefix <temp-dir> playwright-core
// NODE_PATH=<temp-dir>/node_modules node perf/bench/gfx/horizon.cjs <output-dir> [port] [scene...]
// Requires Chrome. Each run uses a temporary browser profile and a new settlement. Run variants sequentially.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

async function run() {
  const [, , dir, port = "5173", ...names] = process.argv;
  if (!dir || !/^\d+$/.test(port)) throw new Error("Specify an output directory and optionally the local Vite port.");
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-unsafe-webgpu", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--enable-gpu", "--ignore-gpu-blocklist"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on("pageerror", (e) => console.error(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" || /WebGPU|WGSL/i.test(m.text())) console.warn(m.text());
    });
    await page.goto("http://127.0.0.1:" + port + "/");
    await page.waitForFunction(() => window.__engine && window.simClient?.loaded.value);
    const adapter = await page.evaluate(() => {
      const info = window.__engine.engine.device.adapterInfo;
      window.simClient.setSpeed(0);
      window.simClient.found({ name: "Bench", lat: 56.26193, lng: 41.86946, foundedAt: 1765000000000 }, 100);
      return [info.vendor, info.architecture, info.description, info.isFallbackAdapter];
    });
    console.log("Adapter", adapter);
    await page.waitForFunction(() => window.simClient.state.value);
    await page.addScriptTag({ path: ".claude/bench.js" });
    await page.evaluate(() => {
      const b = window.__bench;
      b.pin();
      const low = (t) => ({ center: [41.86946, 56.26193], distance: 10, heading: 30 + 90 * t, pitch: 80 });
      const sweep = (t) => ({ ...low(t), center: [41.876, 56.266] });
      Object.assign(b.scenes, { low: () => low(0), turn: low, forest: () => sweep(0), sweep });
    });
    for (const name of names.length ? names : ["forest", "sweep", "low", "turn", "tilt", "top"]) {
      const result = await page.evaluate(async (scene) => {
        const { engine, view } = window.__engine;
        const b = window.__bench;
        const at = b.scenes[scene];
        if (!Object.hasOwn(b.scenes, scene)) throw new Error("Unknown scene " + scene);
        if (scene === "turn" || scene === "sweep") await b.run(at, { warm: 200, ms: 3000 });
        const warm = scene === "forest" ? 18000 : 4000;
        const m = await b.run(at, { warm, ms: 4500 });
        return { ...m, forest: window.forest.stats, culling: window.forest.culling, stats: engine.terrain.stats, camera: view.camera() };
      }, name);
      console.log(name, result.frames, "frames in 4.5s, median CPU/GPU ms", result.cpu[0], result.gpu[0]);
      fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify({ adapter, ...result }, null, 2));
      const shot = await page.evaluate(() => new Promise((resolve) => {
        const e = window.__engine.engine;
        const off = e.onFrame(() => {
          off();
          resolve(e.canvas.toDataURL());
        });
      }));
      fs.writeFileSync(path.join(dir, name + ".png"), Buffer.from(shot.split(",")[1], "base64"));
    }
  } finally {
    await browser.close();
  }
}

run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
