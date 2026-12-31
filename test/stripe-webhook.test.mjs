// The Stripe webhook unlocks a paid plan even when the buyer never returns, once only, and ignores other products.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_LOCAL_MAIL = "1";
const SECRET = "whsec_unit_test_only";
process.env.STRIPE_SECRET_KEY = "sk_test_unit"; process.env.STRIPE_WEBHOOK_SECRET = SECRET;
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
const sessions = {};
const mock = http.createServer((req, res) => {
  const id = req.url.split("/").pop().split("?")[0];
  res.setHeader("content-type", "application/json");
  if (sessions[id]) res.end(JSON.stringify(sessions[id])); else { res.statusCode = 404; res.end(JSON.stringify({ error: { message: "no" } })); }
});
await new Promise((r) => mock.listen(0, "127.0.0.1", r));
process.env.HS_STRIPE_BASE = "http://127.0.0.1:" + mock.address().port;
const { default: hook } = await import("../netlify/functions/stripe-webhook.mjs");
const store = await import("../netlify/lib/store.mjs");
const sign = (raw, secret = SECRET, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
const send = (evt, opts = {}) => { const raw = JSON.stringify(evt); return hook(new Request("http://x/api/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": opts.sig || sign(raw) } })); };
const evt = (o, type = "checkout.session.completed") => ({ type, data: { object: o } });
const paid = { id: "cs_live_1", status: "complete", payment_status: "paid", mode: "subscription", subscription: "sub_1", customer: "cus_1", metadata: { app: "hindsited", email: "Buyer@Example.com", plan: "solo", interval: "month" } };

test("bad signature is refused", async () => { assert.equal((await send(evt(paid), { sig: "t=1,v1=00" })).status, 400); });
test("another product's payment is ignored and writes nothing", async () => {
  const r = await send(evt({ id: "cs_o", metadata: { app: "omniflow" } })); assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ignored: "not a HindSited plan" }); assert.equal(await store.getUser("buyer@example.com"), null);
});
test("a paid plan is unlocked once, even if the webhook arrives twice", async () => {
  sessions.cs_live_1 = paid;
  const a = await (await send(evt(paid))).json(); assert.equal(a.state, "unlocked");
  const u = await store.getUser("buyer@example.com");
  assert.equal(u.subs.length, 1); assert.equal(u.subs[0].plan, "solo"); assert.deepEqual(u.payments, ["cs_live_1"]);
  const b = await (await send(evt(paid))).json(); assert.equal(b.state, "already");
  assert.equal((await store.getUser("buyer@example.com")).subs.length, 1);
});
test("the event body is not trusted: an unpaid session in Stripe unlocks nothing", async () => {
  sessions.cs_live_2 = { ...paid, id: "cs_live_2", payment_status: "unpaid", status: "open", metadata: { ...paid.metadata, email: "fake@example.com" } };
  const r = await (await send(evt({ ...paid, id: "cs_live_2", metadata: { ...paid.metadata, email: "fake@example.com" } }))).json();
  assert.equal(r.state, "ignored"); assert.equal(await store.getUser("fake@example.com"), null);
});
test("a Stripe outage answers 502 so Stripe retries", async () => { assert.equal((await send(evt({ ...paid, id: "cs_missing" }))).status, 502); });
test("missing secret refuses everything", async () => { const s = process.env.STRIPE_WEBHOOK_SECRET; delete process.env.STRIPE_WEBHOOK_SECRET; assert.equal((await send(evt(paid))).status, 503); process.env.STRIPE_WEBHOOK_SECRET = s; });
test("paid, closed the tab, never came back: the next visit unlocks it once; open checkouts wait, expired ones are forgotten", async () => {
  const { settlePending } = await import("../netlify/lib/unlock.mjs"), email = "tab@example.com", md = { ...paid.metadata, email };
  sessions.cs_p1 = { ...paid, id: "cs_p1", subscription: "sub_p1", metadata: md }; sessions.cs_p2 = { ...paid, id: "cs_p2", status: "open", payment_status: "unpaid", metadata: md }; sessions.cs_p3 = { ...paid, id: "cs_p3", status: "expired", payment_status: "unpaid", metadata: md };
  sessions.cs_p4 = { ...paid, id: "cs_p4", metadata: { app: "omniflow", email } };
  await store.saveUser({ ...store.newUser(email), pending: ["cs_p3", "cs_p2", "cs_p1", "cs_gone"] });
  const u = await settlePending(await store.getUser(email));
  assert.deepEqual(u.subs.map((x) => [x.id, x.plan]), [["sub_p1", "solo"]]); assert.deepEqual(u.pending, ["cs_p2", "cs_gone"]);
  const again = await settlePending(await store.getUser(email)); assert.equal(again.subs.length, 1); assert.deepEqual(again.payments, ["cs_p1"]);
  sessions.cs_p2 = { ...sessions.cs_p2, status: "complete", payment_status: "paid", mode: "payment", subscription: null, metadata: { ...md, plan: "agency" } }; // paid later
  const later = await settlePending(await store.getUser(email)); assert.equal(later.lifetime[0].plan, "agency"); assert.deepEqual(later.pending, ["cs_gone"]);
  await store.saveUser({ ...store.newUser("other@example.com"), pending: ["cs_p4"] }); assert.equal(((await settlePending(await store.getUser("other@example.com"))).subs || []).length, 0);
});
test.after(() => mock.close());
