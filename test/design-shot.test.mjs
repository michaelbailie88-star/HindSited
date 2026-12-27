// The redesign picture: LazyLeads sends a finished design, the camera photographs it. Run with HS_LOCAL_CHROME set.
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_ALLOW_LOCAL = "1"; process.env.LAZYLEADS_SHARED_SECRET = "y".repeat(32);
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import audit, { MOCK_MAX, mockKey } from "../netlify/functions/mini-audit.mjs";
import bg from "../netlify/functions/mini-shot-bg.mjs";
import live from "../netlify/functions/live-design.mjs";
import view from "../netlify/functions/mini-shot.mjs";
import { closeShared } from "../netlify/lib/browser.mjs";
import { miniShots } from "../netlify/lib/store.mjs";
import { recKey, qKey, pageKey } from "../netlify/lib/shot.mjs";
let shots = 0;
const srv = http.createServer(async (q, r) => { if (q.url.startsWith("/api/mini-shot-bg")) { shots++; r.writeHead(202); r.end(); await bg(new Request("http://127.0.0.1:8194" + q.url, { method: "POST", headers: { "x-hs-key": q.headers["x-hs-key"] } })); return; } r.writeHead(404); r.end(); });
await new Promise((r) => srv.listen(8194, "127.0.0.1", r));
const ask = async (body, secret = process.env.LAZYLEADS_SHARED_SECRET) => { const r = await audit(new Request("http://127.0.0.1:8194/api/mini-audit", { method: "POST", headers: { "x-lazyleads-secret": secret }, body: JSON.stringify(body) })); return { status: r.status, j: await r.json() }; };
const PAGE = (t) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{margin:0;font:40px sans-serif;background:linear-gradient(#0b4f9c,#fff)}</style></head><body><h1 id="t">${t}</h1><p>${"Some words. ".repeat(40)}</p><script>document.body.innerHTML=""</script></body></html>`;
test("needs the secret, a real design, and a sane size", async () => {
  assert.equal((await ask({ mock: PAGE("x") }, "nope")).status, 404);
  assert.equal((await ask({ mock: "hello" })).status, 400); assert.equal((await ask({ mock: "<!doctype html>" + "x".repeat(MOCK_MAX) })).status, 400); assert.equal(shots, 0);
});
test("one design, one picture; asked again it is the same one; it never gets a public report", { skip: !process.env.HS_LOCAL_CHROME }, async () => {
  const a = await ask({ mock: PAGE("Sample") }); assert.equal(a.j.shot.state, "done"); assert.match(a.j.shot.url, /\/shot\/[a-f0-9]{24}\.jpg$/); assert.ok(Date.parse(a.j.shot.at));
  const b = await ask({ mock: PAGE("Sample") }); assert.equal(b.j.shot.url, a.j.shot.url); assert.equal(shots, 1);
  const id = a.j.shot.url.slice(-28, -4);
  assert.equal(await miniShots().get(qKey(id), { type: "json" }), null);
  const rec = await miniShots().get(recKey(mockKey(PAGE("Sample"))), { type: "json" }); assert.equal(rec.html, undefined, "the design itself isn't kept");
  const l = await live(new Request("http://127.0.0.1:8194/live/" + id)), page = await l.text(); assert.equal(l.status, 200); assert.ok(page.includes(">Sample</h1>") && page.includes("Design concept, not the official website"));
  assert.match(l.headers.get("content-security-policy"), /default-src 'none'.*sandbox$/); assert.match(l.headers.get("x-robots-tag"), /noindex/);
  await miniShots().set(pageKey("f".repeat(24)), PAGE("Old"), { metadata: { at: "2020-01-01T00:00:00Z" } });
  for (const x of ["f".repeat(24), "a".repeat(24), "../x"]) assert.equal((await live(new Request("http://127.0.0.1:8194/live/" + x))).status, 404);
  const v = await view(new Request("http://127.0.0.1:8194/shot/" + id + ".jpg")); assert.equal(v.status, 200); assert.ok((await v.arrayBuffer()).byteLength > 4000);
});
test.after(async () => { srv.close(); await closeShared(); });
