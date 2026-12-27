// Run from the repo root: node perf/bench/gfx/gpu-recovery.cjs <output-directory>
// GPU_BROWSER=/path/to/chrome, GPU_SOFTWARE=1 for a separately identified software run.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const dir = process.argv[2];
if (!dir) throw Error("Provide an output directory");
fs.mkdirSync(dir, { recursive: true });

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn" });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({
      ...(process.env.GPU_BROWSER ? { executablePath: process.env.GPU_BROWSER } : { channel: "chrome" }),
      headless: true,
      args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", ...(process.env.GPU_SOFTWARE ? [
        "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
        "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--disable-vulkan-surface",
      ] : [])],
    });
    const url = "http://127.0.0.1:" + server.httpServer.address().port;
    const rows = [];
    const persist = () => fs.writeFileSync(path.join(dir, "gpu-recovery.json"), JSON.stringify(rows, null, 2));
    for (const lang of ["en", "ru"]) {
      const expected = lang === "en" ? {
        unsupported: "This browser does not support WebGPU", startup: "Could not start the map",
        lost: "Graphics device lost", retry: "Reload game",
      } : {
        unsupported: "Браузер не поддерживает WebGPU", startup: "Не удалось запустить карту",
        lost: "Связь с видеокартой прервана", retry: "Перезагрузить игру",
      };
      for (const failure of ["unsupported", "startup", "lost"]) {
        const c = await browser.newContext({ viewport: { width: 800, height: 600 }, locale: lang });
        const p = await c.newPage();
        const errors = [];
        p.on("pageerror", e => errors.push(e.message));
        await c.addInitScript(({ failure, lang }) => {
          localStorage.setItem("rebirth.lang", lang);
          localStorage.setItem("rebirth.shadows", "off");
          localStorage.setItem("rebirth.antialias", "1");
          if (sessionStorage.getItem("recoveryRetry")) return; // the button must open a new, uncontaminated page
          if (failure === "unsupported") Object.defineProperty(navigator, "gpu", { value: undefined });
          if (failure === "startup" && navigator.gpu)
            GPUAdapter.prototype.requestDevice = async () => { throw Error("QA-induced startup refusal"); };
        }, { failure, lang });
        try {
          await p.goto(url, { waitUntil: "domcontentloaded" });
          let adapter = null;
          if (failure === "lost") {
            await p.waitForFunction(() => window.__engine?.engine && window.simClient?.loaded.value, null, { timeout: 60000 });
            adapter = await p.evaluate(async () => {
              const engine = window.__engine.engine;
              window.__recoveryFrames = 0;
              engine.onFrame(() => ++window.__recoveryFrames);
              const a = engine.device.adapterInfo;
              if (!engine.lost) await engine.device.queue.onSubmittedWorkDone();
              return { vendor: a.vendor, architecture: a.architecture, fallback: a.isFallbackAdapter };
            });
            assert.ok(await p.waitForFunction(() => window.__recoveryFrames >= 3, null, { timeout: 12000 }));
            await p.evaluate(() => window.__engine.engine.device.destroy());
          }
          const dialog = p.getByRole("dialog", { name: expected[failure] });
          await dialog.waitFor();
          assert.equal(await dialog.count(), 1);
          await p.screenshot({ path: path.join(dir, lang + "-" + failure + ".png") });
          await p.keyboard.press("Escape");
          assert.ok(await dialog.isVisible());
          if (failure === "lost") {
            const before = await p.evaluate(() => {
              window.__engine.engine.start(); // lost devices cannot start a second RAF loop
              return { frames: window.__recoveryFrames, canvasConnected: window.__engine.engine.canvas.isConnected };
            });
            await p.setViewportSize({ width: 720, height: 540 });
            await p.waitForTimeout(300);
            assert.equal(await p.evaluate(() => window.__recoveryFrames), before.frames);
            assert.equal(before.canvasConnected, false);
          }
          await p.evaluate(() => sessionStorage.setItem("recoveryRetry", "1"));
          await Promise.all([p.waitForEvent("framenavigated"), dialog.getByRole("button", { name: expected.retry }).click()]);
          if (failure === "lost") {
            await p.waitForFunction(() => window.__engine?.engine && window.simClient?.loaded.value, null, { timeout: 60000 });
            await p.waitForTimeout(300);
            assert.equal(await p.locator(".engine-recovery").count(), 0);
            assert.ok(await p.evaluate(() => window.__engine.engine.canvas.isConnected));
          }
          assert.deepEqual(errors, []);
          rows.push({ lang, failure, adapter, modal: true, retry: true, errors });
          persist();
          console.log(lang, failure, "PASS", adapter);
        } finally { await c.close(); }
      }
    }
  } finally { await browser?.close(); await server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
