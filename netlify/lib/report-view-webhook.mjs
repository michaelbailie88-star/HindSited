// LazyLeads Partner reports: a LazyLeads user sends a prospect a link to a HindSited report, and (if they switched it on)
// is told ONCE, by email, when that prospect opens it.
//
// This only ever applies to reports reached through a signed LazyLeads Partner link (?lp=...). A report made any other
// way (someone using HindSited on their own) has no partner record, so nothing here runs and nobody is notified.
//
// What the sender is told: the business name they gave LazyLeads, the report link, and the time it was first opened.
// What is never collected or sent: the viewer's name, IP address, device, location or how many times they looked.
import crypto from "node:crypto";
import { reports, counters, fingerprint } from "./store.mjs";
import { sendMail } from "./mail.mjs";
import { siteKey } from "./guard.mjs";

export const PARTNER_VIA = "lazyleads";
export const TOKEN_MAX_AGE_MS = 60 * 864e5; // a link stays valid for 60 days
export const DAILY_CAP = 25;                // alerts per sender address per day
const env = (k) => (typeof Netlify !== "undefined" && Netlify.env ? Netlify.env.get(k) : process.env[k]) || "";
export const sharedSecret = () => { const s = env("LAZYLEADS_SHARED_SECRET"); return s && s.length >= 24 ? s : ""; };

const b64 = (b) => Buffer.from(b).toString("base64url");
const mac = (body, secret) => crypto.createHmac("sha256", secret).update("hs-partner-v1." + body).digest("base64url");
const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z]{2,}$/i;
const clean = (s, n) => String(s || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// Token = "v1." + base64url(JSON {to, biz, h, t}) + "." + HMAC. Minted by LazyLeads' server, checked here.
export function signPartner({ to, biz, host, now = Date.now(), free = false }, secret = sharedSecret()) {
  if (!secret || !EMAIL.test(String(to || "")) || !host) return "";
  const body = b64(JSON.stringify({ to: String(to).toLowerCase(), biz: clean(biz, 80), h: String(host).toLowerCase(), t: now, ...(free ? { f: 1 } : {}) }));
  return `v1.${body}.${mac(body, secret)}`;
}
export function verifyPartner(token, { host, now = Date.now(), secret = sharedSecret() } = {}) {
  if (!secret || typeof token !== "string" || token.length > 600) return null;
  const [v, body, sig] = token.split(".");
  if (v !== "v1" || !body || !sig) return null;
  const want = Buffer.from(mac(body, secret)), got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let p; try { p = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
  if (!p || !EMAIL.test(String(p.to || "")) || typeof p.h !== "string" || !Number.isFinite(p.t)) return null;
  if (now - p.t > TOKEN_MAX_AGE_MS || p.t - now > 864e5) return null;
  if (host && siteKey(p.h) !== siteKey(host)) return null; // a link for one website can't be reused on another (www. and subdomains of the same site are fine)
  return { to: p.to, biz: clean(p.biz, 80), host: p.h, ...(p.f === 1 ? { free: true } : {}) };
}

// What gets saved on the report when it is made from a valid partner link. Nothing else about the viewer is ever added.
export const partnerRecord = (p, now = Date.now()) => ({ via: PARTNER_VIA, by: p.to, biz: p.biz, at: new Date(now).toISOString(), ...(p.free ? { free: true } : {}) });
// The only part of the partner record the public report API ever shows.
export const publicPartner = (r) => (r && r.partner && r.partner.via === PARTNER_VIA ? { via: PARTNER_VIA } : null);

export const LL_APP_URL = "https://lazyleads.net/app/";
// Only for a sender on the free LazyLeads plan: one calm paragraph at the end of the alert. Never in a paid sender's alert.
const FREE_NOTE = "Starter ($19/month) finds the businesses, writes the email and tells you the moment they look, every month.";
export function hotLeadEmail({ biz, host, reportUrl, at, free = false }) {
  const who = biz || host;
  const when = new Date(at).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto" }) + " Eastern";
  const subject = `Hot lead: ${who} just opened their website report`;
  const text = [
    `${who} just opened the HindSited report you sent them for ${host}.`,
    "", `Opened: ${when}`, `Report: ${reportUrl}`, "",
    "People who just looked at their own problems are the easiest to talk to. A short, friendly reply now beats one next week.",
    "", "You're getting this because you turned on \"Tell me when a prospect opens their report\" in LazyLeads. You are told once per report.",
    "We don't know or share who opened it, only that someone did. Nothing else about the viewer is collected.",
    ...(free ? ["", FREE_NOTE, `See plans: ${LL_APP_URL}`] : []),
  ].join("\n");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#1a1d29"><p style="font-size:13px;font-weight:700;color:#c2410c;letter-spacing:.04em">HOT LEAD</p><h2 style="margin:.2em 0">${esc(who)} just opened their report</h2><p>They opened the HindSited report you sent for <b>${esc(host)}</b>.</p><p style="color:#555">Opened ${esc(when)}</p><p><a href="${esc(reportUrl)}" style="background:#2540d9;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">See what they saw</a></p><p>People who just looked at their own problems are the easiest to talk to. A short, friendly reply now beats one next week.</p><p style="font-size:12px;color:#777">You turned on "Tell me when a prospect opens their report" in LazyLeads. You are told once per report. We don't know or share who opened it, only that someone did.</p>${free ? `<p style="border-top:1px solid #e5e7eb;padding-top:12px;margin-top:18px;color:#1a1d29">${esc(FREE_NOTE)} <a href="${esc(LL_APP_URL)}" style="color:#2540d9">See plans</a></p>` : ""}</div>`;
  return { subject, text, html };
}

// Called when the report page reports it was shown. Never throws: it must not break viewing a report.
export async function onReportView(id, { viewerEmail = "", origin = "https://hindsited.com", now = Date.now(), deps = {} } = {}) {
  const { getReport = (i) => reports().get(i, { type: "json" }), claim = defaultClaim, release = defaultRelease, send = sendMail, capOk = defaultCap } = deps;
  try {
    const r = await getReport(id);
    if (!r || r.kind === "compare" || r.state !== "done") return { sent: false, why: "not-ready" };
    const p = r.partner;
    if (!p || p.via !== PARTNER_VIA || !EMAIL.test(String(p.by || ""))) return { sent: false, why: "not-partner" };
    if (viewerEmail && viewerEmail.toLowerCase() === p.by) return { sent: false, why: "sender-preview" }; // the sender checking their own link
    if (!(await claim(id, now))) return { sent: false, why: "already-sent" };
    if (!(await capOk(p.by, now))) { await release(id); return { sent: false, why: "daily-cap" }; }
    const mail = hotLeadEmail({ biz: p.biz, host: r.site || "their website", reportUrl: `${origin.replace(/\/$/, "")}/r/${id}`, at: now, free: p.free === true });
    try { await send({ to: p.by, subject: mail.subject, html: mail.html, text: mail.text, tags: ["hindsited", "hot-lead"] }); }
    catch { await release(id); return { sent: false, why: "mail-failed" }; }
    return { sent: true };
  } catch { return { sent: false, why: "error" }; }
}
// one alert per report, enforced by a write that only succeeds the first time
async function defaultClaim(id, now) { return (await counters().setJSON("pv/" + id, { at: new Date(now).toISOString() }, { onlyIfNew: true })).modified; }
async function defaultRelease(id) { await counters().delete("pv/" + id); }
async function defaultCap(email, now) {
  const key = "pvday/" + (await fingerprint("pv:" + email.toLowerCase())) + "/" + new Date(now).toISOString().slice(0, 10);
  const cur = (await counters().get(key, { type: "json" })) || { n: 0 };
  if (cur.n >= DAILY_CAP) return false;
  await counters().setJSON(key, { n: cur.n + 1 });
  return true;
}
export { siteKey };
