// LazyLeads -> HindSited bridge: a fast one-page check that LazyLeads' server
// calls to get proof for an outreach email.
// POST /api/mini-audit  {url}   header X-LazyLeads-Secret: <LAZYLEADS_SHARED_SECRET>
//   -> { url, mobileSpeedScore, hasDmarc, topIssues:[{category, severity, plainEnglish, emailHook, ...}], fullScanUrl, speedPending, ... }
// With no LAZYLEADS_SHARED_SECRET set (or a short one) this route does not exist.
//
// Timing: Netlify answers normal functions within 10 seconds, and Google's speed
// test usually takes longer, so the speed score is fetched by the background
// function mini-speed-bg and saved into the same cache entry. Until it lands the
// answer says speedPending:true; asking again later returns it.
import crypto from "node:crypto";
import { json, normalizeUrl, assertPublicHost, safeFetch, siteKey } from "../lib/guard.mjs";
import { miniAudits, appSecret } from "../lib/store.mjs";
import { auditHtml, parseDoh, emailAuth, summarize, cacheKey, cacheFresh, ownsDomain, SPEED_RETRY_MS } from "../lib/miniaudit.mjs";
import { SHOT_RETRY_MS } from "../lib/shot.mjs";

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

async function startShot(origin, key) {
  try { await fetch(`${origin}/api/mini-shot-bg?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "x-hs-key": await appSecret() }, signal: AbortSignal.timeout(4000) }); return true; }
  catch { return false; }
}

async function startSpeed(origin, key) {
  try { await fetch(`${origin}/api/mini-speed-bg?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "x-hs-key": await appSecret() }, signal: AbortSignal.timeout(4000) }); return true; }
  catch { return false; }
}

export default async (req) => {
  if (!allowed(req)) return json({ error: "Not found." }, 404);
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let url;
  try {
    const body = await req.json();
    url = normalizeUrl(body && body.url);
    await assertPublicHost(url.hostname);
  } catch (e) {
    const m = String((e && e.code) || "") + " " + String((e && e.message) || "");
    return json({ error: /blocked-host/.test(m) ? "That address isn't a public website." : /ENOTFOUND|EAI_AGAIN|getaddrinfo/.test(m) ? "That website's address doesn't exist." : (e && e.message) || "Bad request." }, 400);
  }
  const origin = new URL(req.url).origin;
  const store = miniAudits();
  const key = cacheKey(url.href);
  const old = await store.get(key, { type: "json" }).catch(() => null);
  if (cacheFresh(old)) {
    // speed test never finished (cold start, Google busy): try once more, at most every 3 minutes
    if (old.speed && old.speed.state === "pending" && Date.now() - Date.parse(old.speed.startedAt || old.at) > SPEED_RETRY_MS) {
      old.speed.startedAt = new Date().toISOString();
      await store.setJSON(key, old).catch(() => {});
      await startSpeed(origin, key);
    }
    // no picture yet (older cached check) or the last try never finished: start one, at most every 3 minutes
    if (old.reachable !== false && !(old.speed && old.speed.state === "skipped") && (!old.shot || ((old.shot.state === "pending" || old.shot.state === "error") && Date.now() - Date.parse(old.shot.startedAt || old.shot.at || old.at) > SHOT_RETRY_MS))) {
      old.shot = { state: "pending", startedAt: new Date().toISOString() };
      await store.setJSON(key, old).catch(() => {});
      await startShot(origin, key);
    }
    return json(summarize(old, { fullScanBase: origin, cached: true }));
  }
  const entry = await runMiniAudit(url.href);
  if (entry.speed.state === "pending") entry.speed.startedAt = new Date().toISOString();
  if (entry.reachable !== false && entry.speed.state !== "skipped") entry.shot = { state: "pending", startedAt: new Date().toISOString() };
  await store.setJSON(key, entry).catch(() => {});
  if (entry.speed.state === "pending") await startSpeed(origin, key);
  if (entry.shot) await startShot(origin, key);
  return json(summarize(entry, { fullScanBase: origin, cached: false }));
};

export const config = { path: "/api/mini-audit" };
