// LazyLeads -> HindSited bridge: a fast one-page check that LazyLeads' server
// calls to get proof for an outreach email.
// POST /api/mini-audit  {url, waitShot?} | {url, only:"shot"} | {warm:true}   header X-LazyLeads-Secret: <LAZYLEADS_SHARED_SECRET>
//   -> { url, mobileSpeedScore, hasDmarc, topIssues:[{category, severity, plainEnglish, emailHook, ...}], fullScanUrl, speedPending, ... }
// With no LAZYLEADS_SHARED_SECRET set (or a short one) this route does not exist.
//
// Timing: Netlify answers normal functions within 10 seconds, and Google's speed
// test usually takes longer, so the speed score is fetched by the background
// function mini-speed-bg and saved into the same cache entry. Until it lands the
// answer says speedPending:true; asking again later returns it.
import crypto from "node:crypto";
import { json, normalizeUrl, assertPublicHost, safeFetch, siteKey } from "../lib/guard.mjs";
import { miniAudits, miniShots, appSecret } from "../lib/store.mjs";
import { auditHtml, parseDoh, emailAuth, summarize, cacheKey, cacheFresh, ownsDomain, SPEED_RETRY_MS } from "../lib/miniaudit.mjs";
import { SHOT_RETRY_MS, SHOT_STALE_MS, SHOT_REUSE_MS, recKey, shotUrl } from "../lib/shot.mjs";

const WAIT_MS = 6000; // Netlify answers normal functions within 10 seconds
const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();
const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
export function allowed(req) {
  const key = env("LAZYLEADS_SHARED_SECRET");
  if (!key || key.length < 24) return false;
  return crypto.timingSafeEqual(digest(req.headers.get("x-lazyleads-secret") || ""), digest(key));
}

const DOH = () => env("HS_DOH_BASE") || "https://cloudflare-dns.com/dns-query";
export async function doh(name, type, { timeout = 2500 } = {}) {
  try {
    const r = await fetch(`${DOH()}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(timeout) });
    if (!r.ok) return null;
    return parseDoh(await r.json(), type);
  } catch { return null; }
}

// The whole check for one address, with the network parts passed in so tests can fake them.
export async function runMiniAudit(href, { fetchPage = (u) => safeFetch(u, { timeout: 6000, maxBytes: 1_500_000 }), lookup = doh, now = Date.now() } = {}) {
  const u = new URL(href);
  const domain = siteKey(u.hostname);
  const dnsP = ownsDomain(domain)
    ? Promise.all([lookup(domain, "MX"), lookup(domain, "TXT"), lookup("_dmarc." + domain, "TXT")]).then(([mx, txt, dmarc]) => emailAuth({ domain, mx, txt, dmarc }))
    : Promise.resolve(null);
  const entry = { url: u.href, finalUrl: u.href, at: new Date(now).toISOString(), reachable: true, findings: [], facts: null, emailAuth: null, speed: { state: "pending" } };
  let page = null;
  try { page = await fetchPage(u.href); } catch { page = null; }
  entry.emailAuth = await dnsP;
  if (!page) {
    entry.reachable = false; entry.speed = { state: "skipped" };
    entry.findings = [{ rule: "site_down", evidence: u.hostname + " did not load", extra: null }];
    return entry;
  }
  entry.finalUrl = page.url || u.href;
  if (page.status >= 400) {
    entry.reachable = false; entry.speed = { state: "skipped" };
    entry.findings = [{ rule: "http_error", evidence: "HTTP " + page.status, extra: { status: page.status } }];
    return entry;
  }
  const ct = (page.headers && page.headers.get && page.headers.get("content-type")) || "text/html";
  if (!/html/i.test(ct)) { entry.speed = { state: "skipped" }; entry.facts = { platform: null, thinHtml: true }; return entry; }
  const out = auditHtml(page.body, { finalUrl: entry.finalUrl, robotsHeader: (page.headers && page.headers.get && page.headers.get("x-robots-tag")) || "", now });
  entry.findings = out.findings; entry.facts = out.facts;
  return entry;
}

// ---- the phone picture. It runs on its own, next to the check: LazyLeads asks for it the moment a scan starts ({only:"shot"}),
// so it is usually finished by the time the check is.
async function startShot(origin, key) {
  try { await fetch(`${origin}/api/mini-shot-bg?${key ? "key=" + encodeURIComponent(key) : "warm=1"}`, { method: "POST", headers: { "x-hs-key": await appSecret() }, signal: AbortSignal.timeout(4000) }); return true; }
  catch { return false; }
}

export function shotDue(rec, now = Date.now()) {
  if (!rec || !rec.state) return true;
  const age = now - Date.parse(rec.state === "done" ? rec.at : rec.state === "error" ? rec.at || rec.startedAt : rec.startedAt);
  return !(age < (rec.state === "done" ? SHOT_REUSE_MS : rec.state === "error" ? SHOT_RETRY_MS : SHOT_STALE_MS));
}
const shotRec = (key) => miniShots().get(recKey(key), { type: "json" }).catch(() => null);
async function ensureShot(origin, key, href) {
  const rec = await shotRec(key);
  if (!shotDue(rec)) return rec;
  const fresh = { state: "pending", startedAt: new Date().toISOString(), href };
  await miniShots().setJSON(recKey(key), fresh);
  await startShot(origin, key);
  return fresh;
}
// Holds the answer until the picture is ready (or the time is up), so the app hears about it at once instead of asking over and over.
async function waitForShot(key, rec, until) {
  while (rec && rec.state === "pending" && Date.now() < until) { await new Promise((r) => setTimeout(r, 300)); rec = (await shotRec(key)) || rec; }
  return rec;
}

// ---- the redesign picture: LazyLeads sends a finished one-page design, the same camera photographs it at the same phone size.
// Only LazyLeads' server can ask (shared secret). The picture links to the design itself at /live/<id> (unguessable, not indexed, marked as a concept, no scripts), under the same 90-day rules.
export const MOCK_MAX = 120_000;
export const mockKey = (html) => "m/" + crypto.createHash("sha1").update("mock:" + html).digest("hex");
async function mockPicture(origin, body, began) {
  const html = body.mock;
  if (html.length < 200 || html.length > MOCK_MAX || !/^<!doctype html>/i.test(html)) return json({ error: "Bad design." }, 400);
  const key = mockKey(html); let rec = await shotRec(key);
  if (shotDue(rec)) {
    rec = { state: "pending", startedAt: new Date().toISOString(), html };
    await miniShots().setJSON(recKey(key), rec);
    await startShot(origin, key);
  }
  rec = await waitForShot(key, rec, began + WAIT_MS);
  return json({ ok: true, shot: rec.state === "done" ? { state: "done", url: shotUrl(origin, rec.id), at: rec.at } : { state: rec.state } });
}

async function startSpeed(origin, key) {
  try { await fetch(`${origin}/api/mini-speed-bg?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "x-hs-key": await appSecret() }, signal: AbortSignal.timeout(4000) }); return true; }
  catch { return false; }
}

export default async (req) => {
  if (!allowed(req)) return json({ error: "Not found." }, 404);
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let url, body; const began = Date.now();
  try {
    body = await req.json();
    if (body && body.warm === true) { await startShot(new URL(req.url).origin, ""); return json({ ok: true }); }
    if (body && typeof body.mock === "string") return await mockPicture(new URL(req.url).origin, body, began);
    url = normalizeUrl(body && body.url);
    await assertPublicHost(url.hostname);
  } catch (e) {
    const m = String((e && e.code) || "") + " " + String((e && e.message) || "");
    return json({ error: /blocked-host/.test(m) ? "That address isn't a public website." : /ENOTFOUND|EAI_AGAIN|getaddrinfo/.test(m) ? "That website's address doesn't exist." : (e && e.message) || "Bad request." }, 400);
  }
  const origin = new URL(req.url).origin;
  const store = miniAudits();
  const key = cacheKey(url.href);
  if (body.only === "shot") { const rec = await ensureShot(origin, key, url.href); return json({ ok: true, shot: { state: rec.state } }); }
  const old = await store.get(key, { type: "json" }).catch(() => null);
  if (cacheFresh(old)) {
    // speed test never finished (cold start, Google busy): try once more, at most every 3 minutes
    if (old.speed && old.speed.state === "pending" && Date.now() - Date.parse(old.speed.startedAt || old.at) > SPEED_RETRY_MS) {
      old.speed.startedAt = new Date().toISOString();
      await store.setJSON(key, old).catch(() => {});
      await startSpeed(origin, key);
    }
    if (old.reachable !== false && !(old.speed && old.speed.state === "skipped")) {
      const had = old.shot && old.shot.state === "done" && !(await shotRec(key)) ? old.shot : null; // a check from before pictures had their own record
      let rec = had || (await ensureShot(origin, key, url.href));
      if (body.waitShot === true) rec = await waitForShot(key, rec, began + WAIT_MS);
      old.shot = rec;
    }
    return json(summarize(old, { fullScanBase: origin, cached: true }));
  }
  const shotP = ensureShot(origin, key, url.href).catch(() => null); // alongside the check, not after it
  const entry = await runMiniAudit(url.href);
  if (entry.speed.state === "pending") entry.speed.startedAt = new Date().toISOString();
  await store.setJSON(key, entry).catch(() => {});
  if (entry.speed.state === "pending") await startSpeed(origin, key);
  if (entry.reachable !== false && entry.speed.state !== "skipped") { await shotP; entry.shot = await shotRec(key); }
  return json(summarize(entry, { fullScanBase: origin, cached: false }));
};

export const config = { path: "/api/mini-audit" };
