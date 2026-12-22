// Phone screenshot of a checked homepage: take it, store it, serve it for 90 days, count email opens.
// Run: HS_LOCAL_CHROME=/path/to/chrome node --test test/mini-shot.test.mjs
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_ALLOW_LOCAL = "1";
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { miniAudits, miniShots, appSecret } from "../netlify/lib/store.mjs";
import { shotExpired, SHOT_MS, imgKey, cntKey, captureShot, newShotId, recKey } from "../netlify/lib/shot.mjs";
import { shotView, summarize } from "../netlify/lib/miniaudit.mjs";
import serve from "../netlify/functions/mini-shot.mjs";
import bg from "../netlify/functions/mini-shot-bg.mjs";
import clean from "../netlify/functions/mini-shot-clean.mjs";
import { launchBrowser, sharedBrowser, closeShared } from "../netlify/lib/browser.mjs";
import { cacheKey } from "../netlify/lib/miniaudit.mjs";

const jpeg = (w, h) => { const b = Buffer.alloc(6000, 7); b[0] = 0xff; b[1] = 0xd8; return b; };
const get = (path, init) => serve(new Request("https://hindsited.com" + path, init));
const ID = "0123456789abcdef01234567";

test("shotView: pending, done (with a well-formed id only), error and none", () => {
  assert.deepEqual(shotView(null, "https://hindsited.com"), { state: "none" });
  assert.deepEqual(shotView({ state: "pending" }, "https://hindsited.com"), { state: "pending" });
  assert.deepEqual(shotView({ state: "error" }, "https://hindsited.com"), { state: "error" });
  assert.deepEqual(shotView({ state: "done", id: ID, at: "2026-12-16T10:00:00Z" }, "https://hindsited.com/"), { state: "done", url: "https://hindsited.com/shot/" + ID + ".jpg", at: "2026-12-16T10:00:00Z" });
  assert.deepEqual(shotView({ state: "done", id: "../../etc", at: "x" }, "https://hindsited.com"), { state: "error" });
});
test("summarize carries the picture state", () => {
  const e = { url: "https://a.ca/", finalUrl: "https://a.ca/", at: new Date().toISOString(), reachable: true, findings: [], facts: { platform: null }, emailAuth: null, speed: { state: "pending" }, shot: { state: "done", id: ID, at: "2026-12-16T10:00:00Z" } };
  assert.equal(summarize(e).shot.state, "done"); assert.match(summarize(e).shot.url, /\/shot\/0123456789abcdef01234567\.jpg$/);
  delete e.shot; assert.deepEqual(summarize(e).shot, { state: "none" });
});
test("shotExpired: 90 days, and anything without a date", () => {
  const now = Date.now();
  assert.equal(shotExpired(new Date(now - SHOT_MS + 3600e3).toISOString(), now), false);
  assert.equal(shotExpired(new Date(now - SHOT_MS - 3600e3).toISOString(), now), true);
  assert.equal(shotExpired("", now), true); assert.equal(shotExpired(undefined, now), true);
});
test("/shot/<id>.jpg: serves the picture, refuses bad ids, counts only email loads, forgets after 90 days", async () => {
  const st = miniShots();
  await st.set(imgKey(ID), jpeg(), { metadata: { at: new Date().toISOString() } });
  await st.setJSON(cntKey(ID), { email: 0, first: "", last: "" });
  const r = await get("/shot/" + ID + ".jpg");
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/jpeg"); assert.equal(r.headers.get("cache-control"), "no-cache"); assert.equal(r.headers.get("x-robots-tag"), "noindex");
  assert.equal(Buffer.from(await r.arrayBuffer())[0], 0xff);
  assert.equal((await st.get(cntKey(ID), { type: "json" })).email, 0, "an app load is not an email open");
  await get("/shot/" + ID + ".jpg?m=e"); await get("/shot/" + ID + ".jpg?m=e");
  await get("/shot/" + ID + ".jpg?m=e", { method: "HEAD" });
  const c = await st.get(cntKey(ID), { type: "json" });
  assert.equal(c.email, 2, "two GET loads from an email; HEAD does not count"); assert.ok(c.first && c.last);
  for (const bad of ["/shot/abc.jpg", "/shot/" + ID.toUpperCase() + ".jpg", "/shot/../x.jpg", "/shot/" + ID + ".png", "/shot/ffffffffffffffffffffffff.jpg"]) assert.equal((await get(bad)).status, 404, bad);
  assert.equal((await get("/shot/" + ID + ".jpg", { method: "POST" })).status, 404);
  await st.set(imgKey(ID), jpeg(), { metadata: { at: new Date(Date.now() - SHOT_MS - 1000).toISOString() } });
  assert.equal((await get("/shot/" + ID + ".jpg")).status, 404);
  assert.equal(await st.get(imgKey(ID), { type: "arrayBuffer" }), null, "expired picture is deleted when asked for");
});
test("daily clean-up deletes pictures older than 90 days and keeps the rest", async () => {
  const st = miniShots(), old = newShotId(), fresh = newShotId(), nodate = newShotId();
  await st.set(imgKey(old), jpeg(), { metadata: { at: new Date(Date.now() - SHOT_MS - 5000).toISOString() } }); await st.setJSON(cntKey(old), { email: 1 });
  await st.set(imgKey(fresh), jpeg(), { metadata: { at: new Date().toISOString() } });
  await st.set(imgKey(nodate), jpeg());
  await clean();
  assert.equal(await st.get(imgKey(old), { type: "arrayBuffer" }), null); assert.equal(await st.get(cntKey(old), { type: "json" }), null);
  assert.ok(await st.get(imgKey(fresh), { type: "arrayBuffer" }));
  assert.equal(await st.get(imgKey(nodate), { type: "arrayBuffer" }), null);
});

// ---- the real browser, against a local page with a cookie banner
const pageHtml = `<!doctype html><title>Sample Bakery</title><body style="margin:0;font:16px sans-serif"><div id="cookie-banner" style="position:fixed;top:0;left:0;right:0;height:300px;background:#f00;color:#fff">We use cookies</div><h1 style="margin-top:20px">Sample Bakery</h1><div style="height:900px;background:linear-gradient(#fbf3e6,#c98b4b)"></div></body>`;
const PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const body = { "/latepic": `<h1>Sample Bakery on Main Street, Guelph, Ontario</h1><img src="/pic?700" width="390" height="500">`, "/below": `<h1>Sample Bakery on Main Street, Guelph, Ontario</h1><div style="height:3000px;background:linear-gradient(#fbf3e6,#c98b4b)"></div><img src="/pic?6000" width="390" height="500">`,
  "/app": `<div id="r"></div><script>setTimeout(()=>{document.getElementById("r").innerHTML='<div style="height:1200px;background:linear-gradient(#274,#c98b4b)"><h1>Sample Bakery on Main Street, Guelph, Ontario, fresh daily</h1></div>'},600)</script>`,
  "/fade": `<style>@keyframes f{from{opacity:0}}.x{animation:f 3s both;height:1200px;background:#128a3c}</style><div class="x">Sample Bakery on Main Street, Guelph, Ontario, fresh daily</div>` };
const web = http.createServer((q, r) => { const p = q.url; if (p === "/gone") { r.writeHead(404); return r.end("no"); }
  if (p.startsWith("/pic")) return setTimeout(() => { r.writeHead(200, { "content-type": "image/png" }); r.end(PX); }, +p.split("?")[1]);
  setTimeout(() => { r.writeHead(200, { "content-type": "text/html" }); r.end(body[p] ? `<!doctype html><title>t</title><body style="margin:0">${body[p]}</body>` : pageHtml); }, p === "/slow" ? 1200 : 0); });
await new Promise((r) => web.listen(8191, "127.0.0.1", r));
const dims = (b) => { let i = 2; while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + b.readUInt16BE(i + 2); } };
test("captureShot: phone-sized JPEG of the top of the page, cookie banner hidden; 404 gives nothing", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const browser = await launchBrowser();
  try {
    const buf = await captureShot(browser, "http://127.0.0.1:8191/");
    assert.ok(buf && buf[0] === 0xff && buf[1] === 0xd8, "a JPEG");
    assert.deepEqual(dims(buf), { w: 585, h: 1266 });
    assert.ok(buf.length > 4000 && buf.length < 400000, "size " + buf.length);
    // the red banner would make the top 450px red; with it hidden the first rows are the cream page background
    const page = await browser.newPage(); await page.setViewport({ width: 585, height: 1266 });
    await page.setContent(`<img id="i" src="data:image/jpeg;base64,${buf.toString("base64")}">`);
    const px = await page.evaluate(() => { const i = document.getElementById("i"), c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return Array.from(x.getImageData(300, 500, 1, 1).data); });
    assert.ok(!(px[0] > 200 && px[1] < 80 && px[2] < 80), "banner is gone, pixel " + px);
    await page.close();
    assert.equal(await captureShot(browser, "http://127.0.0.1:8191/gone"), null);
  } finally { await browser.close(); }
});
const call = async (key, k) => bg(new Request("https://x.test/api/mini-shot-bg?" + key, { method: "POST", headers: { "x-hs-key": k || (await appSecret()) } }));
const pend = async (href) => { const key = cacheKey(href); await miniShots().setJSON(recKey(key), { state: "pending", startedAt: new Date().toISOString(), href }); return key; };
const rec = (key) => miniShots().get(recKey(key), { type: "json" });
test("mini-shot-bg: takes the picture for a pending record; ignores a wrong key; never touches the check itself", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const key = await pend("http://127.0.0.1:8191/");
  await call("key=" + key, "wrong"); assert.equal((await rec(key)).state, "pending");
  await call("key=" + key);
  const e = await rec(key);
  assert.equal(e.state, "done"); assert.match(e.id, /^[a-f0-9]{24}$/); assert.ok(e.ms.all > 0);
  assert.equal((await miniShots().get("q/" + e.id, { type: "json" })).key, key, "the public quick report can find this check");
  assert.equal((await get("/shot/" + e.id + ".jpg")).status, 200);
  assert.equal(await miniAudits().get(key, { type: "json" }), null, "the check and the picture don't overwrite each other");
});
test("mini-shot-bg: a page that won't load records an error, not a hang; an older run never overwrites a newer one", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const key = await pend("http://127.0.0.1:8191/gone"); await call("key=" + key);
  assert.equal((await rec(key)).state, "error");
  const k2 = await pend("http://127.0.0.1:8191/slow"), run = call("key=" + k2);
  await new Promise((r) => setTimeout(r, 300)); await miniShots().setJSON(recKey(k2), { state: "pending", startedAt: "newer", href: "http://127.0.0.1:8191/" }); await run;
  assert.equal((await rec(k2)).startedAt, "newer"); assert.equal((await rec(k2)).state, "pending");
});
test("the browser is kept between pictures and replaced when it has died", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const a = await sharedBrowser(), b = await sharedBrowser(); assert.equal(a, b);
  a.process().kill("SIGKILL"); await new Promise((r) => setTimeout(r, 300));
  const c = await sharedBrowser(); assert.notEqual(c, a); assert.ok(c.connected);
});
test("the picture waits for what is on the first screen, and no longer than that", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const b = await sharedBrowser(), shoot = async (p) => { const times = {}; const buf = await captureShot(b, "http://127.0.0.1:8191" + p, { times }); return { buf, times }; };
  const quick = await shoot("/"); assert.ok(quick.buf); assert.ok(quick.times.settle < 1200, "plain page settled in " + quick.times.settle);
  const pic = await shoot("/latepic"); assert.ok(pic.times.settle >= 700, "waited for the slow picture: " + pic.times.settle); assert.ok(pic.times.settle < 3000);
  const app = await shoot("/app"); assert.ok(app.buf, "a page drawn by script is not photographed blank"); assert.ok(app.times.settle >= 600);
  const below = await shoot("/below"); assert.ok(below.buf); assert.ok(below.times.settle < 2200, "a picture far down the page doesn't hold it up: " + below.times.settle);
  const fade = await shoot("/fade"); assert.ok(fade.buf);
  const pg = await b.newPage(); await pg.setContent(`<img id="i" src="data:image/jpeg;base64,${fade.buf.toString("base64")}">`);
  const px = await pg.evaluate(() => { const i = document.getElementById("i"), c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return Array.from(x.getImageData(300, 300, 1, 1).data); }); await pg.close();
  assert.ok(px[1] > 100 && px[0] < 90, "a 3-second fade-in is finished in the picture, pixel " + px);
});
test.after(async () => { await closeShared(); web.closeAllConnections(); web.close(); });
