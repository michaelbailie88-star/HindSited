// The public Quick report at /q/<id>. Run: node --test test/quick.test.mjs
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_ALLOW_LOCAL = "1";
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
import test from "node:test";
import assert from "node:assert/strict";
import { miniAudits, miniShots } from "../netlify/lib/store.mjs";
import { imgKey, qKey } from "../netlify/lib/shot.mjs";
import { summarize, cacheKey } from "../netlify/lib/miniaudit.mjs";
import quick from "../netlify/functions/quick.mjs";

const ID = "abcdef0123456789abcdef01";
const KEY = cacheKey("https://guelphdentalcare.ca/");
const entry = (over = {}) => ({ url: "https://guelphdentalcare.ca/", finalUrl: "https://guelphdentalcare.ca/", at: new Date().toISOString(), reachable: true,
  findings: [{ rule: "no_tap_to_call", evidence: "519-822-3888", extra: null }, { rule: "no_title", evidence: "", extra: null }], facts: { platform: null },
  emailAuth: null, speed: { state: "done", score: 41 }, shot: { state: "done", id: ID, at: new Date().toISOString() }, ...over });
const get = (p) => quick(new Request("https://hindsited.com" + p));
const jpeg = Buffer.alloc(6000, 7);

test("summarize gives a quick link only when the picture is done", () => {
  assert.equal(summarize(entry(), { fullScanBase: "https://hindsited.com" }).quickUrl, "https://hindsited.com/q/" + ID);
  assert.equal(summarize(entry({ shot: { state: "pending" } })).quickUrl, "");
  assert.equal(summarize(entry({ shot: { state: "done", id: "../x" } })).quickUrl, "");
});
test("quick page: picture, speed score, problems, escaped, noindex, no login", async () => {
  await miniAudits().setJSON(KEY, entry()); await miniShots().set(imgKey(ID), jpeg, { metadata: { at: new Date().toISOString() } }); await miniShots().setJSON(qKey(ID), { key: KEY, at: new Date().toISOString() });
  const r = await get("/q/" + ID); const h = await r.text();
  assert.equal(r.status, 200); assert.match(r.headers.get("x-robots-tag"), /noindex/);
  assert.match(h, /guelphdentalcare\.ca on a phone/); assert.match(h, /src="https:\/\/hindsited\.com\/shot\/abcdef0123456789abcdef01\.jpg"/);
  assert.match(h, /41<small>\/100/); assert.match(h, /What's holding it back/); assert.match(h, /\/\?scan=https%3A%2F%2Fguelphdentalcare\.ca%2F"/);
  assert.ok(!/<script/i.test(h));
});
test("quick page: the partner code is passed on only when well formed", async () => {
  const ok = await (await get("/q/" + ID + "?lp=v1.abc.def")).text(); assert.match(ok, /&amp;lp=v1\.abc\.def/);
  const bad = await (await get("/q/" + ID + "?lp=%22%3E%3Cscript%3E")).text(); assert.ok(!/lp=/.test(bad));
});
test("quick page: unknown, malformed or expired ids go to the home page", async () => {
  for (const p of ["/q/" + "0".repeat(24), "/q/nope", "/q/../x"]) { const r = await get(p); assert.equal(r.status, 302); }
  const OLD = "111111111111111111111111";
  await miniShots().set(imgKey(OLD), jpeg, { metadata: { at: "2020-01-01T00:00:00Z" } }); await miniShots().setJSON(qKey(OLD), { key: KEY, at: "2020-01-01T00:00:00Z" });
  assert.equal((await get("/q/" + OLD)).status, 302);
});
test("quick page: a site that is down has no page", async () => {
  await miniAudits().setJSON(KEY, entry({ reachable: false }));
  assert.equal((await get("/q/" + ID)).status, 302);
});
