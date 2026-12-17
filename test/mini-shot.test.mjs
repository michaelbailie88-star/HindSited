// Phone screenshot of a checked homepage: take it, store it, serve it for 90 days, count email opens.
// Run: HS_LOCAL_CHROME=/path/to/chrome node --test test/mini-shot.test.mjs
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_ALLOW_LOCAL = "1";
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { miniAudits, miniShots, appSecret } from "../netlify/lib/store.mjs";
import { shotExpired, SHOT_MS, imgKey, cntKey, captureShot, newShotId } from "../netlify/lib/shot.mjs";
import { shotView, summarize } from "../netlify/lib/miniaudit.mjs";
import serve from "../netlify/functions/mini-shot.mjs";
import bg from "../netlify/functions/mini-shot-bg.mjs";
import clean from "../netlify/functions/mini-shot-clean.mjs";
import { launchBrowser } from "../netlify/lib/browser.mjs";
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
const web = http.createServer((q, r) => { if (q.url === "/gone") { r.writeHead(404); return r.end("no"); } r.writeHead(200, { "content-type": "text/html" }); r.end(pageHtml); });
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
test("mini-shot-bg: takes the picture for a pending check and records it; ignores a wrong key", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const href = "http://127.0.0.1:8191/", key = cacheKey(href), at = new Date().toISOString();
  await miniAudits().setJSON(key, { url: href, finalUrl: href, at, reachable: true, findings: [], facts: {}, speed: { state: "done", score: 80 }, shot: { state: "pending", startedAt: at } });
  await bg(new Request("https://x.test/api/mini-shot-bg?key=" + key, { method: "POST", headers: { "x-hs-key": "wrong" } }));
  assert.equal((await miniAudits().get(key, { type: "json" })).shot.state, "pending");
  await bg(new Request("https://x.test/api/mini-shot-bg?key=" + key, { method: "POST", headers: { "x-hs-key": await appSecret() } }));
  const e = await miniAudits().get(key, { type: "json" });
  assert.equal(e.shot.state, "done"); assert.match(e.shot.id, /^[a-f0-9]{24}$/);
  assert.equal((await miniShots().get("q/" + e.shot.id, { type: "json" })).key, key, "the public quick report can find this check");
  const r = await get("/shot/" + e.shot.id + ".jpg"); assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(e).includes("Sample Bakery"), "no page content is stored in the check");
});
test("mini-shot-bg: a page that won't load records an error, not a hang", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const href = "http://127.0.0.1:8191/gone", key = cacheKey(href), at = new Date().toISOString();
  await miniAudits().setJSON(key, { url: href, finalUrl: href, at, reachable: true, findings: [], facts: {}, speed: { state: "done", score: 80 }, shot: { state: "pending", startedAt: at } });
  await bg(new Request("https://x.test/api/mini-shot-bg?key=" + key, { method: "POST", headers: { "x-hs-key": await appSecret() } }));
  assert.equal((await miniAudits().get(key, { type: "json" })).shot.state, "error");
});
test.after(() => web.close());
