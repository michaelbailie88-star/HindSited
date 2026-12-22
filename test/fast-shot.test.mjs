// The picture runs next to the check, not after it: LazyLeads can start it early, warm the browser, and wait for it in one call.
// Run: HS_LOCAL_CHROME=/path/to/chrome node --test test/fast-shot.test.mjs
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_ALLOW_LOCAL = "1"; process.env.LAZYLEADS_SHARED_SECRET = "x".repeat(32); process.env.HS_DOH_BASE = "http://127.0.0.1:8193/dns";
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import audit, { shotDue } from "../netlify/functions/mini-audit.mjs";
import bg from "../netlify/functions/mini-shot-bg.mjs";
import { closeShared } from "../netlify/lib/browser.mjs";
import { miniAudits, miniShots } from "../netlify/lib/store.mjs";
import { cacheKey } from "../netlify/lib/miniaudit.mjs";
import { recKey } from "../netlify/lib/shot.mjs";

let shots = 0, warms = 0, speeds = 0;
const srv = http.createServer(async (q, r) => {
  if (q.url.startsWith("/api/mini-shot-bg")) { if (/warm=1/.test(q.url)) warms++; else shots++; r.writeHead(202); r.end(); if (process.env.HS_LOCAL_CHROME) await bg(new Request("http://127.0.0.1:8193" + q.url, { method: "POST", headers: { "x-hs-key": q.headers["x-hs-key"] } })); return; }
  if (q.url.startsWith("/api/mini-speed-bg")) { speeds++; r.writeHead(202); return r.end(); }
  if (q.url.startsWith("/dns")) { r.writeHead(200, { "content-type": "application/json" }); return r.end("{}"); }
  if (q.url === "/down") { r.writeHead(500); return r.end("x"); }
  setTimeout(() => { r.writeHead(200, { "content-type": "text/html" }); r.end(`<!doctype html><title>Sample Bakery</title><body><h1>Sample Bakery on Main Street, Guelph, Ontario</h1><div style="height:900px;background:linear-gradient(#fbf3e6,#c98b4b)"></div></body>`); }, 150);
});
await new Promise((r) => srv.listen(8193, "127.0.0.1", r));
const ask = async (body, secret = process.env.LAZYLEADS_SHARED_SECRET) => { const r = await audit(new Request("http://127.0.0.1:8193/api/mini-audit", { method: "POST", headers: { "x-lazyleads-secret": secret }, body: JSON.stringify(body) })); return { status: r.status, j: await r.json() }; };
const S = (p) => "http://127.0.0.1:8193" + p;

test("shotDue: reuse a day-old picture, leave a running one alone, retry a failed or dead one", () => {
  const now = Date.now(), ago = (s) => new Date(now - s * 1000).toISOString();
  assert.equal(shotDue(null, now), true);
  assert.equal(shotDue({ state: "done", at: ago(3600) }, now), false); assert.equal(shotDue({ state: "done", at: ago(90000) }, now), true);
  assert.equal(shotDue({ state: "pending", startedAt: ago(20) }, now), false); assert.equal(shotDue({ state: "pending", startedAt: ago(70) }, now), true);
  assert.equal(shotDue({ state: "error", at: ago(20) }, now), false); assert.equal(shotDue({ state: "error", at: ago(50) }, now), true);
  assert.equal(shotDue({ state: "done", at: "nonsense" }, now), true);
});
test("wrong secret: nothing starts", async () => { const n = shots + warms; assert.equal((await ask({ warm: true }, "nope")).status, 404); assert.equal((await ask({ url: S("/a"), only: "shot" }, "nope")).status, 404); assert.equal(shots + warms, n); });
test("warm only starts the browser", async () => { assert.deepEqual((await ask({ warm: true })).j, { ok: true }); assert.equal(warms, 1); assert.equal(shots, 0); });
test("early start, then the check, then one waiting call: one picture, delivered as soon as it is ready", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const url = S("/shop"), n = shots, t0 = Date.now();
  assert.deepEqual((await ask({ url, only: "shot" })).j, { ok: true, shot: { state: "pending" } });
  assert.equal(await miniAudits().get(cacheKey(url), { type: "json" }), null, "starting the picture makes no check");
  const first = await ask({ url }); assert.equal(first.j.cached, false); assert.equal(first.j.reachable, true);
  const w = await ask({ url, waitShot: true });
  assert.equal(w.j.shot.state, "done"); assert.match(w.j.shot.url, /\/shot\/[a-f0-9]{24}\.jpg$/); assert.match(w.j.quickUrl, /\/q\/[a-f0-9]{24}$/);
  assert.equal(shots - n, 1, "one picture, however many asked"); assert.ok(Date.now() - t0 < 6000, "took " + (Date.now() - t0));
});
test("the check on its own still starts a picture; an unreachable site shows none", async () => {
  const n = shots; const a = await ask({ url: S("/solo") }); assert.equal(shots - n, 1); assert.ok(["pending", "done"].includes(a.j.shot.state));
  const d = await ask({ url: S("/down") }); assert.equal(d.j.reachable, false); assert.deepEqual(d.j.shot, { state: "none" });
});
test("waiting gives up in time to answer", async () => {
  const url = S("/stuck"), key = cacheKey(url);
  await miniAudits().setJSON(key, { url, finalUrl: url, at: new Date().toISOString(), reachable: true, findings: [], facts: { platform: null }, emailAuth: null, speed: { state: "done", score: 50 } });
  await miniShots().setJSON(recKey(key), { state: "pending", startedAt: new Date().toISOString(), href: url });
  const t0 = Date.now(), r = await ask({ url, waitShot: true }); assert.equal(r.j.shot.state, "pending"); assert.ok(Date.now() - t0 < 7500 && Date.now() - t0 > 5000);
});
test("a check saved before pictures had their own record keeps its picture", async () => {
  const url = S("/older"), key = cacheKey(url), id = "0123456789abcdef01234567", n = shots;
  await miniAudits().setJSON(key, { url, finalUrl: url, at: new Date().toISOString(), reachable: true, findings: [], facts: { platform: null }, emailAuth: null, speed: { state: "done", score: 50 }, shot: { state: "done", id, at: new Date().toISOString() } });
  assert.match((await ask({ url })).j.shot.url, new RegExp(id)); assert.equal(shots, n);
});
test.after(async () => { await closeShared(); srv.closeAllConnections(); srv.close(); });
