import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import assert from "node:assert/strict";

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const wait = async (probe, label) => {
  for (let i = 0; i < 250; i++) {
    try { const result = await probe(); if (result) return result; } catch {}
    await delay(80);
  }
  throw new Error(`Timed out: ${label}`);
};
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5194", "--strictPort"],
  { stdio: "ignore", windowsHide: true });
const profile = await mkdtemp(join(tmpdir(), "rebirth-stack-edge-"));
const browser = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=9247", `--user-data-dir=${profile}`, "about:blank"],
  { stdio: "ignore", windowsHide: true });
let socket;
try {
  await wait(async () => (await fetch("http://127.0.0.1:5194/dev/stack-browser-check.html")).ok, "vite");
  const target = await wait(async () => (await (await fetch("http://127.0.0.1:9247/json/list")).json()).find(x => x.type === "page"), "Edge");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const pending = new Map();
  let id = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const requests = [];
  const errors = [];
  socket.addEventListener("message", async ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const callback = pending.get(message.id);
      if (message.error) callback?.reject(Error(JSON.stringify(message.error)));
      else callback?.resolve(message.result);
      pending.delete(message.id);
    }
    if (message.method === "Network.responseReceived" && message.params.response.status >= 400) errors.push([message.params.response.status, message.params.response.url]);
    if (message.method === "Network.loadingFailed") errors.push(message.params.errorText);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description);
    if (message.method !== "Fetch.requestPaused") return;
    const { request, requestId } = message.params;
    const pathname = new URL(request.url).pathname;
    const idx = Number(/Stack_fixture_([0-9]+)/.exec(pathname)?.[1]);
    if (!Number.isInteger(idx)) {
      await send("Fetch.failRequest", { requestId, errorReason: "Aborted" });
      return;
    }
    const thumb = pathname.split("/").at(-1).startsWith("400px-");
    requests.push({ idx, thumb, url: request.url });
    if (idx === 1 && !thumb) {
      await send("Fetch.failRequest", { requestId, errorReason: "Failed" });
      return;
    }
    const width = thumb ? 400 : 1920;
    const height = width * (idx % 2 ? 0.9 : 0.7);
    const color = `hsl(${idx * 29}, 50%, 50%)`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="55%" font-size="90" fill="white">${idx}</text></svg>`;
    await send("Fetch.fulfillRequest", {
      requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "image/svg+xml" }],
      body: Buffer.from(svg).toString("base64"),
    });
  });
  const js = async expression => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Fetch.enable", { patterns: [
    { urlPattern: "https://upload.wikimedia.org/*" },
    { urlPattern: "https://commons.wikimedia.org/*" },
    { urlPattern: "https://*.wikidata.org/*" },
    { urlPattern: "https://*.wikipedia.org/*" },
  ] });
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
  };
  const move = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  const clickAt = async (x, y) => {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  };
  const visiblePoint = selector => js(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    for (const fraction of [.5,.9,.95,.8,.65,.25,.1]) {
      for (const across of [.5,.2,.8]) {
        const x = r.left + across*r.width, y = r.top + fraction*r.height;
        if (el.contains(document.elementFromPoint(x,y))) return {x,y};
      }
    }
    return null;
  })()`);
  const click = async selector => {
    const { x, y } = await wait(() => visiblePoint(selector), selector);
    await clickAt(x, y);
  };
  const primary = ".book-current .heritage-photo-zoom";
  const stage = ".notebook-photo-viewer";
  const current = `${stage} .notebook-photo-view > img`;
  const currentTitle = () => js(`document.querySelector(${JSON.stringify(current)})?.alt`);
  const expectPhoto = n => wait(async () => (await currentTitle()) === `Stack fixture ${n}`, `photo ${n}`);
  const foot = () => js(`document.querySelector(".book-foot")?.textContent`);
  const card = ".notebook-photo-card[data-photo-index]";
  for (const [width, height, mobile] of [[1280, 850, false], [390, 844, true]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: mobile ? "reduce" : "no-preference" }] });
    await send("Page.navigate", { url: "http://127.0.0.1:5194/dev/stack-browser-check.html?lang=en" });
    try {
      await wait(() => js(`document.querySelector("${primary} img")?.naturalWidth`), "lead loaded");
    } catch (error) {
      console.error(errors, requests, await js("[location.href,document.readyState,document.body.innerHTML.slice(0,1500),document.querySelector('vite-error-overlay')?.shadowRoot?.textContent?.slice(-1400)]"));
      throw error;
    }
    await delay(1100);
    const page = await foot();
    assert.match(page, /1 \/ [3-9]/);
    await click(primary);
    await expectPhoto(0);
    await wait(() => js(`document.querySelector("${current}")?.naturalWidth >= 1900`), "high-resolution source");
    assert(await js(`parseFloat(getComputedStyle(document.querySelector("${current}")).borderTopWidth) > 0`));
    const source = await js(`document.querySelector("${stage} .notebook-photo-caption a").href`);
    assert.equal(source, "https://commons.wikimedia.org/wiki/File:Stack_fixture_0.jpg");
    await key("ArrowRight", 39);
    await expectPhoto(1);
    await wait(() => requests.some(({ idx, thumb }) => idx === 1 && !thumb), "failed large-image request");
    await wait(() => js(`document.querySelector("${current}")?.naturalWidth === 400`), "thumbnail fallback");
    for (let i = 2; i < 8; i++) { await key("ArrowRight", 39); await expectPhoto(i); }
    assert.equal(await foot(), page);
    await click(`${stage} .notebook-photo-next`);
    await expectPhoto(8);
    await click(`${stage} .notebook-photo-prev`);
    await expectPhoto(7);
    await delay(400);

    const cardIndices = await js(`Array.from(document.querySelectorAll("${card}"), x => Number(x.dataset.photoIndex))`);
    assert(cardIndices.length > 1);
    const choice = cardIndices.at(-1);
    const selector = `${card}[data-photo-index="${choice}"]`;
    const point = await wait(() => visiblePoint(selector), "exposed card tab");
    if (!mobile) {
      const bottom = () => js(`(() => {const e=document.querySelector('${selector}'); return e.querySelector("img").getBoundingClientRect().bottom})()`);
      await move(3, 3);
      await delay(250);
      const resting = await bottom();
      await move(point.x, point.y);
      await delay(250);
      const pulled = await bottom();
      assert(pulled > resting + 3, `card did not pull out (${resting} → ${pulled})`);
    }
    await click(selector);
    await expectPhoto(choice);
    assert.equal(await foot(), page);
    await key("Escape", 27);
    await wait(() => js(`!document.querySelector("${stage}") && document.querySelector("dialog.book-dialog")?.open`), "viewer dismissed");
    assert(await js(`document.activeElement?.matches("${primary}")`));
    const pages = Number(page.split("/").at(-1).trim());
    for (let n = 2; n <= pages; n++) {
      await key("PageDown", 34);
      await wait(async () => (await foot()).endsWith(n + " / " + pages), "notebook page " + n);
      await wait(() => js('document.querySelector(".book-dialog")?.dataset.motion === "still"'), "page turn");
    }
    const lastPage = await foot();
    const lastPrint = '.book-current .book-gallery button:has(img[alt="Stack fixture 9"])';
    await click(lastPrint);
    await expectPhoto(9);
    await key("ArrowRight", 39); await expectPhoto(0);
    await key("ArrowLeft", 37); await expectPhoto(9);
    assert.equal(await foot(), lastPage);
    await key("Escape", 27);
    await wait(() => js('!document.querySelector(".notebook-photo-viewer")'), "return to last page");
    assert(await js("document.activeElement?.matches(" + JSON.stringify(lastPrint) + ")"));

    console.log(`${width}×${height}: resized source and fallback, off-page arrows in both directions, entry from the final notebook page, stack selection, frame, direct source, and focus passed`);
  }
} finally {
  socket?.close();
  browser.kill();
  server.kill();
  await delay(300);
  if (/^rebirth-stack-edge-[a-zA-Z0-9]+$/.test(relative(resolve(tmpdir()), resolve(profile)))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
