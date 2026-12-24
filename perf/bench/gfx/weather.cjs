// Run from the repository root with a running Vite and playwright-core on NODE_PATH.
// node perf/bench/gfx/weather.cjs <output-directory> [port] [desert|forest|town|wildfire]
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

async function run() {
  const [, , dir, port = "5173", site = "forest"] = process.argv;
  if (!dir || !/^\d+$/.test(port)) throw new Error("Provide an output directory and local Vite port");
  const desert = site === "desert";
  const [lng, lat] = desert ? [13, 23] : [41.86946, 56.26193];
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true,
    args: ["--enable-unsafe-webgpu", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--enable-gpu", "--ignore-gpu-blocklist"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", e => console.error(e.message));
    page.on("console", m => { if (/WGSL|WebGPU|validation error|invalid shader/i.test(m.text())) console.warn(m.text().slice(0, 650)); });
    await page.goto("http://127.0.0.1:" + port + "/");
    await page.waitForFunction(() => window.__engine && window.simClient?.loaded.value);
    await page.evaluate(([lng, lat]) => {
      window.simClient.setSpeed(0);
      window.simClient.found({ name: "Weather", lat, lng, foundedAt: 1765000000000 }, 100);
    }, [lng, lat]);
    await page.waitForFunction(() => window.simClient.state.value && window.engineWeather && window.engineIncident);
    await page.addScriptTag({ path: ".claude/bench.js" });
    await page.evaluate(async () => { (await import("/src/map/seasonPreview.ts")).seasonPreview.value = 1; });
    const adapter = await page.evaluate(([lng, lat, site]) => {
      const { engine } = window.__engine;
      window.__bench.pin();
      const high = site === "town";
      window.pose = { center: [lng, lat], distance: high ? 480 : site === "desert" ? 36 : 110, heading: 120, pitch: high ? 49 : site === "desert" ? 83 : 74 };
      const a = engine.device.adapterInfo;
      return [a.vendor, a.architecture, a.description, a.isFallbackAdapter];
    }, [lng, lat, site]);
    console.log("Adapter", adapter);
    const scenes = site === "wildfire" ? ["clear", "fire", "eight", "front", "fireEnd", "clearEnd"] : desert ? ["clear", "approach", "dust", "clearEnd"] : ["clear", "dust", "storm", "fire", "strike", "clearEnd"];
    for (const scene of scenes) {
      const m = await page.evaluate(async (scene) => {
        const { engine } = window.__engine;
        const dust = scene === "dust" ? 1 : scene === "approach" ? 0.45 : 0;
        const thunder = scene === "storm" || scene === "strike" ? 1 : 0;
        Object.assign(window.engineWeather.override, { dust, thunder, snowing: false, snowpack: 0, ice: 0, wind: thunder || dust ? 14 : 2, precip: scene === "storm" ? 2 : 0, direction: 2.62, flash: undefined });
        const burn = scene === "fire" || scene === "strike" || scene === "eight" || scene === "front" || scene === "fireEnd";
        window.engineIncident(burn ? { x: 0, y: 0, phase: "burning", count: scene === "front" ? 96 : scene === "eight" ? 8 : 1, direction: 0.4 } : null);
        const metrics = await window.__bench.run(() => window.pose, { warm: scene === "clear" ? 12000 : 1500, ms: 2800 });
        if (scene === "strike") window.engineIncident({ x: 0, y: 0, phase: "burning", flash: true });
        const image = await new Promise(resolve => {
          const off = engine.onFrame(() => { off(); resolve(engine.canvas.toDataURL()); });
        });
        return { metrics, image };
      }, scene);
      console.log(site, scene, m.metrics.frames, "frames, median CPU/GPU ms", m.metrics.cpu[0], m.metrics.gpu[0]);
      const file = path.join(dir, site + "-" + scene);
      fs.writeFileSync(file + ".png", Buffer.from(m.image.split(",")[1], "base64"));
      fs.writeFileSync(file + ".json", JSON.stringify({ adapter, ...m.metrics }, null, 2));
    }
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
