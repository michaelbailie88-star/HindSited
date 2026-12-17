// LazyLeads Partner reports: signed links, the one-time Hot Lead alert, and the guarantee that reports made any other way never alert.
// Run: node --test test/partner-view.test.mjs   (or npm run test:unit)
process.env.HS_LOCAL_BLOBS = "1"; process.env.HS_LOCAL_MAIL = "1"; process.env.HS_ALLOW_LOCAL = "1";
process.env.LAZYLEADS_SHARED_SECRET = "test-secret-test-secret-12345";
globalThis.Netlify = { env: { get: (k) => process.env[k] } };
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const W = await import("../netlify/lib/report-view-webhook.mjs");
const { reports } = await import("../netlify/lib/store.mjs");
const { outbox } = await import("../netlify/lib/mail.mjs");
const event = (await import("../netlify/functions/event.mjs")).default;
const report = (await import("../netlify/functions/report.mjs")).default;

const NOW = Date.UTC(2026, 11, 2, 15, 0, 0);
const SEC = process.env.LAZYLEADS_SHARED_SECRET;
const tok = (o = {}) => W.signPartner({ to: "Sender@Example.com", biz: "Joe's Plumbing", host: "joesplumbing.ca", now: NOW, ...o }, SEC);

test("token: sign and verify round trip, lowercases the address", () => {
  const p = W.verifyPartner(tok(), { host: "joesplumbing.ca", now: NOW + 1000, secret: SEC });
  assert.deepEqual(p, { to: "sender@example.com", biz: "Joe's Plumbing", host: "joesplumbing.ca" });
});
test("token: refuses tampering, wrong website, wrong secret, expiry, junk", () => {
  const t = tok(), v = (x, o = {}) => W.verifyPartner(x, { host: "joesplumbing.ca", now: NOW + 1000, secret: SEC, ...o });
  assert.ok(v(t));
  const [a, b, c] = t.split(".");
  const evil = Buffer.from(JSON.stringify({ to: "victim@example.com", biz: "x", h: "joesplumbing.ca", t: NOW })).toString("base64url");
  assert.equal(v(`${a}.${evil}.${c}`), null);
  assert.equal(v(t, { host: "other.com" }), null);
  assert.ok(v(t, { host: "www.joesplumbing.ca" }), "www. of the same site is fine");
  assert.equal(v(t, { secret: "another-secret-another-secret-1" }), null);
  assert.equal(v(t, { now: NOW + W.TOKEN_MAX_AGE_MS + 1 }), null);
  assert.equal(v(t, { now: NOW - 3 * 864e5 }), null);
  for (const junk of ["", "v1.x", "v2.a.b", null, undefined, 5, "a".repeat(700)]) assert.equal(v(junk), null);
  assert.equal(W.signPartner({ to: "not-an-email", host: "a.com" }, SEC), "");
  assert.equal(W.signPartner({ to: "a@b.com", host: "a.com" }, ""), "");
  assert.equal(W.verifyPartner(t, { host: "joesplumbing.ca", now: NOW, secret: "" }), null);
});
test("free-plan mark: signed, returned by verify, kept on the record, absent for paid senders", () => {
  const free = W.verifyPartner(tok({ free: true }), { host: "joesplumbing.ca", now: NOW + 1000, secret: SEC });
  assert.deepEqual(free, { to: "sender@example.com", biz: "Joe's Plumbing", host: "joesplumbing.ca", free: true });
  assert.equal(W.partnerRecord(free, NOW).free, true);
  const paid = W.verifyPartner(tok(), { host: "joesplumbing.ca", now: NOW + 1000, secret: SEC });
  assert.equal("free" in paid, false); assert.equal("free" in W.partnerRecord(paid, NOW), false);
  const [a, b, c] = tok({ free: true }).split("."), strip = Buffer.from(JSON.stringify({ to: "sender@example.com", biz: "Joe's Plumbing", h: "joesplumbing.ca", t: NOW })).toString("base64url");
  assert.equal(W.verifyPartner(`${a}.${strip}.${c}`, { host: "joesplumbing.ca", now: NOW + 1000, secret: SEC }), null);
  assert.deepEqual(W.publicPartner({ partner: W.partnerRecord(free, NOW) }), { via: "lazyleads" }, "the public report never shows the mark");
});
test("alert email: the Starter note appears only for a free-plan sender", () => {
  const args = { biz: "Joe's Plumbing", host: "joesplumbing.ca", reportUrl: "https://hindsited.com/r/abc", at: NOW };
  const f = W.hotLeadEmail({ ...args, free: true }), p = W.hotLeadEmail(args), p2 = W.hotLeadEmail({ ...args, free: false });
  for (const x of [f.text, f.html]) { assert.match(x, /Starter \(\$19\/month\)/); assert.match(x, /lazyleads\.net\/app/); }
  for (const x of [p.text, p.html, p2.text, p2.html]) assert.ok(!/Starter|lazyleads\.net/.test(x));
  assert.equal(p.html, p2.html); assert.equal(f.subject, p.subject);
  assert.ok(f.html.includes("See what they saw") && f.text.includes("Report: https://hindsited.com/r/abc"), "the alert itself is unchanged");
});
test("publicPartner shows only 'via LazyLeads', never the sender", () => {
  const r = { partner: W.partnerRecord({ to: "s@e.com", biz: "Joe", host: "j.ca" }, NOW) };
  assert.deepEqual(W.publicPartner(r), { via: "lazyleads" });
  assert.equal(W.publicPartner({}), null); assert.equal(W.publicPartner(null), null);
});
test("email: names the business, links the report, promises nothing about the viewer", () => {
  const m = W.hotLeadEmail({ biz: "Joe's <b>Plumbing</b>", host: "joesplumbing.ca", reportUrl: "https://hindsited.com/r/abc", at: NOW });
  assert.match(m.subject, /^Hot lead: .*opened their website report$/);
  assert.match(m.text, /Opened: Dec 2, 2026/); assert.match(m.text, /https:\/\/hindsited\.com\/r\/abc/);
  assert.ok(!m.html.includes("<b>Plumbing</b>")); // escaped
  assert.match(m.text, /We don't know or share who opened it/);
  assert.match(W.hotLeadEmail({ biz: "", host: "x.ca", reportUrl: "u", at: NOW }).subject, /x\.ca/);
});

const seed = async (id, extra = {}) => reports().setJSON(id, { state: "done", url: "https://joesplumbing.ca/", site: "joesplumbing.ca", owner: null, free: true, tier: "free", createdAt: new Date(NOW).toISOString(), scan: { pages: [], render: {}, speed: {}, domain: null }, ...extra });
const partnerRec = () => W.partnerRecord({ to: "sender@example.com", biz: "Joe's Plumbing", host: "joesplumbing.ca" }, NOW);
const view = (id, headers = {}) => event(new Request("http://x/api/event", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ e: "report_view", id, ref: "" }) }));

test("a partner report alerts the sender exactly once", async () => {
  outbox.length = 0;
  await seed("11111111-aaaa", { partner: partnerRec() });
  assert.equal((await view("11111111-aaaa")).status, 200);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, "sender@example.com"); assert.match(outbox[0].subject, /Joe's Plumbing/);
  await view("11111111-aaaa"); await view("11111111-aaaa");
  assert.equal(outbox.length, 1, "later views never alert again");
});
test("end to end: a free-plan sender's alert carries the Starter note once; a paid sender's alert does not", async () => {
  outbox.length = 0;
  await seed("e2e00000-fee1", { partner: W.partnerRecord({ to: "free@example.com", biz: "Joe's Plumbing", host: "joesplumbing.ca", free: true }, NOW) });
  await seed("e2e00000-0a1d", { partner: partnerRec() });
  await view("e2e00000-fee1"); await view("e2e00000-fee1"); await view("e2e00000-0a1d");
  assert.equal(outbox.length, 2);
  const f = outbox.find((m) => m.to === "free@example.com"), p = outbox.find((m) => m.to === "sender@example.com");
  assert.match(f.text, /Starter \(\$19\/month\)/); assert.match(f.text, /See plans: https:\/\/lazyleads\.net\/app\//);
  assert.ok(!/Starter/.test(p.text));
});
test("a normal report (someone using HindSited on their own) never alerts anyone", async () => {
  outbox.length = 0;
  await seed("22222222-bbbb");
  await seed("33333333-cccc", { owner: "me@mine.com", free: false, tier: "paid" });
  await view("22222222-bbbb"); await view("33333333-cccc"); await view("does-not-exist");
  assert.equal(outbox.length, 0);
});
test("robots, link previews and the HindSited owner never trigger an alert", async () => {
  outbox.length = 0;
  await seed("44444444-dddd", { partner: partnerRec() });
  await view("44444444-dddd", { "user-agent": "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)" });
  await view("44444444-dddd", { "user-agent": "Googlebot/2.1" });
  assert.equal(outbox.length, 0);
  assert.equal((await view("44444444-dddd", { "user-agent": "Mozilla/5.0" })).status, 200);
  assert.equal(outbox.length, 1);
});
test("the sender previewing their own link does not use up the alert", async () => {
  outbox.length = 0;
  await seed("55555555-eeee", { partner: partnerRec() });
  const r = await W.onReportView("55555555-eeee", { viewerEmail: "Sender@example.com", now: NOW });
  assert.deepEqual(r, { sent: false, why: "sender-preview" });
  assert.equal(outbox.length, 0);
  assert.equal((await W.onReportView("55555555-eeee", { now: NOW })).sent, true);
});
test("a report still being scanned doesn't alert; compare records never alert", async () => {
  outbox.length = 0;
  await seed("66666666-ffff", { partner: partnerRec(), state: "running" });
  await seed("77777777-aaaa", { partner: partnerRec(), kind: "compare" });
  assert.equal((await W.onReportView("66666666-ffff", {})).why, "not-ready");
  assert.equal((await W.onReportView("77777777-aaaa", {})).why, "not-ready");
  assert.equal(outbox.length, 0);
});
test("a failed email releases the claim so the next open can try again", async () => {
  await seed("88888888-bbbb", { partner: partnerRec() });
  let n = 0;
  const send = async () => { if (n++ === 0) throw new Error("brevo down"); };
  assert.equal((await W.onReportView("88888888-bbbb", { deps: { send } })).why, "mail-failed");
  assert.equal((await W.onReportView("88888888-bbbb", { deps: { send } })).sent, true);
  assert.equal(n, 2);
});
test("daily cap per sender address", async () => {
  outbox.length = 0;
  for (let i = 0; i < W.DAILY_CAP + 3; i++) {
    const id = "99999999-" + String(i).padStart(4, "0");
    await seed(id, { partner: W.partnerRecord({ to: "busy@example.com", biz: "B" + i, host: "joesplumbing.ca" }, NOW) });
    await W.onReportView(id, { now: NOW });
  }
  assert.equal(outbox.filter((m) => m.to === "busy@example.com").length, W.DAILY_CAP);
});
test("the public report API shows the badge flag but never the sender's address or business name", async () => {
  await seed("aaaaaaaa-1111", { partner: partnerRec(), state: "running", scan: null });
  await seed("bbbbbbbb-2222", { state: "running", scan: null });
  const get = async (id) => { const r = await report(new Request("http://x/api/report?id=" + id)); return [await r.text(), r.status]; };
  const [p] = await get("aaaaaaaa-1111");
  assert.ok(!/sender@example\.com|Joe's Plumbing/.test(p), "partner details leaked");
  assert.deepEqual(JSON.parse(p).partner, { via: "lazyleads" });
  const [n] = await get("bbbbbbbb-2222");
  assert.equal(JSON.parse(n).partner, null);
});
test("check-bg keeps the partner record when a report finishes", () => {
  assert.match(fs.readFileSync(new URL("../netlify/functions/check-bg.mjs", import.meta.url), "utf8"), /base\.partner \? \{ partner: base\.partner \}/);
});
test("scan only trusts a link made for that very website", () => {
  const src = fs.readFileSync(new URL("../netlify/functions/scan.mjs", import.meta.url), "utf8");
  assert.match(src, /verifyPartner\(lp, \{ host: url\.hostname \}\)/);
});
test("privacy policy has the two tracks and the partner section", () => {
  const h = fs.readFileSync(new URL("../public/privacy.html", import.meta.url), "utf8");
  for (const needle of ['id="partner"', "Scanned via LazyLeads Partner", "Two ways HindSited is used", "On your own.", "Through LazyLeads.", "told once", "Effective December 2, 2026", "Nothing changed for anyone using HindSited on their own"]) assert.ok(h.includes(needle), needle);
});
