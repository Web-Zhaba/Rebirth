import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5196", "--strictPort"],
  { stdio: "ignore", windowsHide: true });
const profile = await mkdtemp(join(tmpdir(), "rebirth-stack-edge-"));
const gameSmoke = process.argv.includes("--game-smoke");
const browser = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ["--headless=new", ...(gameSmoke ? ["--enable-unsafe-webgpu", "--use-angle=swiftshader"] : ["--disable-gpu"]), "--no-first-run", "--remote-debugging-port=9249", `--user-data-dir=${profile}`, "about:blank"],
  { stdio: "ignore", windowsHide: true });
let socket;
try {
  await wait(async () => (await fetch("http://127.0.0.1:5196/dev/stack-browser-check.html")).ok, "vite");
  const target = await wait(async () => (await (await fetch("http://127.0.0.1:9249/json/list")).json()).find(x => x.type === "page"), "Edge");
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
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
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
  const layoutOnly = process.argv.includes("--layout-only");
  if (layoutOnly) {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    for (const [width, height, mobile, restored, archiveCount, noCover = false] of [
      [1828,1236,false,true,9], [1280,720,false,true,8], [650,430,false,true,7],
      [390,844,true,true,6], [320,568,true,true,0], [1280,850,false,false,1], [1280,720,false,true,0,true], [390,844,true,false,1,true],
    ]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      await send("Page.navigate", { url: "http://127.0.0.1:5196/dev/stack-browser-check.html?lang=ru&" + (restored ? "restored=1&" : "") + "archives=" + archiveCount + (noCover ? "&noCover=1" : "") });
      await wait(() => js('document.querySelector(".book-current .book-place")?.textContent'), "title loaded");
      if (!noCover) await wait(() => js('document.querySelector(".book-current .book-print img")?.naturalWidth'), "cover loaded");
      await delay(800);
      const visible = await js('(()=>{const fullyVisible=el=>{const leaf=el.closest(".book-leaf");if(leaf.inert||getComputedStyle(leaf).visibility==="hidden")return false;const box=(el.closest(".book-window")||el.closest(".book-content")).getBoundingClientRect(),r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=box.left-8&&r.right<=box.right+8&&r.top>=box.top-4&&r.bottom<=box.bottom+4;};return [...document.querySelectorAll(".book-current .book-print img,.book-current .restored-sketch")].filter(fullyVisible).map(el=>el.alt||"sketch")})()');
      console.log(width+"×"+height+" cover="+JSON.stringify(visible)+" "+await foot());
      const capture = process.argv.find(a => a.startsWith("--capture="))?.slice(10);
      if (capture && restored && width === 1828) {
        const shot = await send("Page.captureScreenshot",{format:"png"});
        await writeFile(capture,Buffer.from(shot.data,"base64"));
      }
      if (!process.argv.includes("--baseline")) {
        assert.equal(visible.length, Number(restored) + Number(!noCover), "missing or duplicated cover photo/sketch");
        const total = Number((await foot()).split("/").at(-1).trim());
        const found = [], gallery = [];
        let textEnded = !restored;
        for (let n = 1; n <= total; n++) {
          const leaves = await js('(()=>{const active=[...document.querySelectorAll(".book-current .book-leaf")].filter(el=>!el.inert&&getComputedStyle(el).visibility!=="hidden");return active.map(el=>{const box=(el.querySelector(".book-window")||el.querySelector(".book-content")).getBoundingClientRect();const intersects=r=>r.width>0&&r.height>0&&r.left<box.right&&r.right>box.left&&r.top<box.bottom&&r.bottom>box.top;const seen=e=>{const range=document.createRange();range.selectNodeContents(e);return [...range.getClientRects()].some(intersects)};const end=el.querySelector(".book-description");let last=false;if(end?.firstChild?.nodeType===Node.TEXT_NODE){const range=document.createRange();range.setStart(end.firstChild,Math.max(0,end.firstChild.length-10));range.setEnd(end.firstChild,end.firstChild.length);last=[...range.getClientRects()].some(intersects)};return {kind:el.querySelector(".book-title-page")?"title":el.querySelector(".book-gallery")?"gallery":"text",end:last,entries:[...el.querySelectorAll(".book-object strong")].filter(seen).map(x=>x.textContent),photos:[...el.querySelectorAll(".book-gallery .heritage-photo-title")].filter(seen).map(x=>x.textContent),nonempty:[...el.querySelectorAll(".book-title-page,.book-gallery .book-print,.book-flow > *")].some(seen)}})})()');
          assert(leaves.length > 0 && leaves.every(l => l.nonempty), "blank navigable leaf on "+n);
          for (const leaf of leaves) {
            if (leaf.kind === "text") {
              if (leaf.end) textEnded = true;
              assert(leaf.entries.length === 0 || textEnded, "finds appeared before the end of the text");
              found.push(...leaf.entries);
            }
            if (leaf.kind === "gallery") {
              assert(textEnded, "gallery appeared before the end of the text");
              assert.equal(found.length, restored ? 3 : 0, "gallery appeared before recorded finds");
              gallery.push(...leaf.photos);
            }
          }
          if (n < total) {
            await key("PageDown",34);
            await wait(async () => (await foot()).endsWith((n+1)+" / "+total), "turn sequentially");
          }
        }
        assert.deepEqual(found, restored ? ["Artifact 0","Artifact 1","Artifact 2"] : []);
        assert.deepEqual(gallery, Array.from({length:archiveCount}, (_,i) => "Stack fixture "+(i+1)));
      }
    }
  }

  if (gameSmoke) {
    await send("Emulation.setDeviceMetricsOverride", { width:1280, height:850, deviceScaleFactor:1, mobile:false });
    await send("Page.navigate", { url:"http://127.0.0.1:5196/dev/stack-browser-check.html?lang=ru" });
    await wait(() => js('document.querySelector(".book-place")?.textContent'), "fixture initialized");
    await js('(async()=>{const {idbStorage}=await import("/src/sim/idbStorage.ts");const {emptyGrowth,seedOf}=await import("/src/sim/growth.ts");const {emptyRoads}=await import("/src/sim/roads.ts");const {emptyZones}=await import("/src/sim/zones.ts");const {excavationSite}=await import("/src/sim/digging.ts");const now=Date.now();const city={name:"Череповец",lat:59.12,lng:37.9,foundedAt:now};const sim={realTime:now,gameMinutes:0,roads:emptyRoads(),zones:emptyZones(),...emptyGrowth(seedOf(now))};const site={id:"manor",name:"Усадьба Гальских",ring:[[-13,-10],[13,-10],[13,10],[-13,10]],area:520,height:8,cls:"school",digId:1,at:0,state:"restored"};sim.finds.foundations=[site];sim.buildings={1:{...excavationSite(site,1,0),template:"museum",state:"active",asItWas:true}};sim.nextBuildingId=2;sim.articles=[{id:"ru:15",title:site.name,x:0,y:0,lat:city.lat,lng:city.lng,at:0,lang:"ru",url:"https://ru.wikipedia.org/wiki/Test_place",extract:"Дворянская усадьба. "+("История объекта и архитектура. ").repeat(20),photos:Array.from({length:10},(_,i)=>({source:i===0?"wikipedia":"archive",title:"Stack fixture "+i,thumbnail:"https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Stack_fixture_"+i+".jpg/400px-Stack_fixture_"+i+".jpg",url:"https://commons.wikimedia.org/wiki/File:Stack_fixture_"+i+".jpg",year:"1980",credit:"Fixture"})),photoCatalogVersion:1}];localStorage.setItem("rebirth.lang","ru");await idbStorage.put({version:4,city,sim});return true})()');
    await send("Page.navigate", { url:"http://127.0.0.1:5196/?lang=ru" });
    try {
      await wait(() => js('!!document.querySelector(".notebook-toggle")'), "running game HUD");
    } catch (e) {
      console.error("Game startup:", await js("document.body.innerText.slice(0,2000)"), errors.slice(-12));
      throw e;
    }
    await js('(async()=>{const{notebookArticleFocus}=await import("/src/ui/notebookFocus.ts");const{openPanel}=await import("/src/ui/panels.ts");notebookArticleFocus.value="ru:15";openPanel("notebook");return true})()');
    await wait(() => js('document.querySelector(".book-place")?.textContent === "Усадьба Гальских"'), "loaded article in real game");
    await wait(() => js('document.querySelector(".book-title-page .restored-sketch") && document.querySelector(".book-title-page .book-print img")?.naturalWidth'), "title illustrations from saved game");
    await delay(1100);
    const geometry = await js('(()=>{const box=document.querySelector(".book-title-page").getBoundingClientRect();return [...document.querySelectorAll(".book-title-page .book-print img,.book-title-page .restored-sketch")].every(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.top>=box.top&&r.bottom<=box.bottom&&r.left>=box.left&&r.right<=box.right})})()');
    assert(geometry, "both first-page illustrations must be visible in the running game");
    for (const selector of [".book-title-page .heritage-photo-title", ".book-tabs .book-ribbon", ".book-title-page .book-locate"]) {
      await move(3,3);
      const rect = () => js('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()');
      const resting = await rect();
      await move(resting[0] + resting[2]*.9, resting[1] + resting[3]*.5);
      await delay(200);
      assert.deepEqual(await rect(), resting, "hover moved the link or bookmark: "+selector);
    }
    const capture = process.argv.find(a => a.startsWith("--capture="))?.slice(10);
    if (capture) {
      const shot = await send("Page.captureScreenshot",{format:"png"});
      await writeFile(capture,Buffer.from(shot.data,"base64"));
    }

    console.log("Full game started from an isolated save and opened the restored dossier through NotebookHost.");
  }
  if (!layoutOnly && !gameSmoke)
  for (const [width, height, mobile] of [[1280, 850, false], [390, 844, true]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: mobile ? "reduce" : "no-preference" }] });
    await send("Page.navigate", { url: "http://127.0.0.1:5196/dev/stack-browser-check.html?lang=en" });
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
