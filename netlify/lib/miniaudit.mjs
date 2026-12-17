// Mini-audit: a fast, one-page version of the HindSited check, made for
// LazyLeads outreach. It reads the homepage HTML (no browser), the business's
// email DNS records and, separately, Google's phone speed score, and turns what
// it finds into plain-English proof that can go in an email.
// Everything in here is pure (no network) so it can be unit-tested; the
// network calls live in netlify/functions/mini-audit.mjs and mini-speed-bg.mjs.
import crypto from "node:crypto";
import { parse } from "node-html-parser";
import { makeTextRules } from "./textrules.mjs";
import { RULES } from "../../public/rules.js";

const TR = makeTextRules();
const HIDDEN_CLASS = /(?:^|\s)(?:visually-hidden|sr-only|screen-reader-text|screen-reader-only|hidden|d-none|hide|is-hidden|u-hidden|visuallyhidden|offscreen)(?:\s|$)/i;
const PRICE_CTX = /price|money|amount|cost|total/i;
const CTA_TEXT = /\b(?:call|phone|book|booking|appointment|schedule|quote|estimate|contact|get started|shop|order|buy|reserve|request|enquire|inquire|donate|sign ?up|join|apply|consult(?:ation)?|visit us|find us|directions|menu)\b/i;
const REVIEW_WIDGET = /elfsight|trustindex|birdeye|podium|yotpo|judge\.me|stamped\.io|trustpilot|reviewsonmywebsite|embedsocial|grade\.us|reviewsolicitors|okendo|loox|google\.com\/maps|widget\.reviews/i;
// How much visible text sits above an element before it stops counting as "the first phone screen".
export const FOLD_CHARS = 600;
// A page with less visible text than this, and with scripts, is built in the browser by JavaScript:
// its HTML alone can't prove that something is missing, so "missing X" checks are skipped.
export const THIN_TEXT = 250;

export const clip = (s, n = 70) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const quoteSafe = (s) => clip(s, 60).replace(/["“”]/g, "'");

// Rules this check can report. Titles and weights come from HindSited's own rulebook so the
// mini-audit and the full report always agree; the email and site-down rules exist only here.
const EXTRA = {
  site_down: { cat: "broken", weight: 10, title: "Your website didn't load when we checked" },
  http_error: { cat: "broken", weight: 10, title: "Your homepage shows an error page" },
  no_dmarc: { cat: "email", weight: 5, title: "Your email domain has no DMARC protection" },
  no_spf: { cat: "email", weight: 4, title: "Your email domain has no SPF record" },
};
export const MINI_RULES = ["site_down", "http_error", "no_https", "noindex", "code_error", "placeholder_contact", "lorem", "zero_price", "template_text",
  "slow_mobile", "no_tap_to_call", "no_cta_fold", "no_title", "no_meta_desc", "no_reviews_home", "old_copyright", "no_dmarc", "no_spf"];
export const ruleInfo = (rule) => EXTRA[rule] || RULES[rule] || null;
export const severityOf = (w) => (w >= 8 ? "high" : w >= 5 ? "medium" : "low");

// ---------------------------------------------------------------- HTML checks
// html: the homepage HTML. finalUrl: where it ended up after redirects. robotsHeader: the X-Robots-Tag header.
// Returns { findings: [{rule, evidence, extra}], facts } - facts are neutral observations other tools can use.
export function auditHtml(html, { finalUrl, robotsHeader = "", now = Date.now() } = {}) {
  const root = parse(String(html || ""), { comment: false, blockTextElements: { script: true, style: false, noscript: false, pre: false } });
  const findings = [];
  const seen = new Set();
  const add = (rule, evidence = "", extra = null) => { if (seen.has(rule)) return; seen.add(rule); findings.push({ rule, evidence: clip(evidence), extra }); };
  const url = new URL(finalUrl);

  // --- head (read before anything is removed)
  const title = clip(root.querySelector("title")?.text || "", 120);
  const desc = clip(root.querySelector('meta[name="description" i]')?.getAttribute("content") || "", 200);
  const robotsMeta = root.querySelectorAll("meta").filter((m) => /^(?:robots|googlebot)$/i.test((m.getAttribute("name") || "").trim()) && /noindex/i.test(m.getAttribute("content") || ""));
  const noindex = robotsMeta.length > 0 || /noindex/i.test(robotsHeader || "");
  const scripts = root.querySelectorAll("script");
  const jsonLd = scripts.filter((s) => /ld\+json/i.test(s.getAttribute("type") || "")).map((s) => s.text).join("\n");
  const widgetSrc = root.querySelectorAll("script[src],iframe[src],link[href]").map((e) => e.getAttribute("src") || e.getAttribute("href") || "").join(" ");
  const telLinks = root.querySelectorAll('a[href^="tel:" i]');
  const generator = (root.querySelector('meta[name="generator" i]')?.getAttribute("content") || "").toLowerCase();

  // --- remove what visitors never see
  root.querySelectorAll("script,style,noscript,template,svg,iframe,select,textarea,code,head").forEach((n) => n.remove());
  root.querySelectorAll("*").forEach((el) => {
    const st = (el.getAttribute("style") || "").replace(/\s/g, "").toLowerCase();
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || HIDDEN_CLASS.test(el.getAttribute("class") || "") || st.includes("display:none") || st.includes("visibility:hidden")) el.remove();
  });

  // --- visible text runs in page order, with the elements that hold them
  const body = root.querySelector("body") || root;
  const runs = [];
  const ctas = [];
  let chars = 0;
  (function walk(node, depth) {
    if (depth > 80) return;
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { const t = c.text; if (t && t.trim()) { runs.push({ text: t, el: node }); chars += t.trim().length; } }
      else if (c.nodeType === 1) {
        const tag = (c.rawTagName || "").toLowerCase();
        if (tag === "a" || tag === "button" || (tag === "input" && /^(?:submit|button)$/i.test(c.getAttribute("type") || ""))) {
          const label = (c.text || c.getAttribute("aria-label") || c.getAttribute("value") || c.getAttribute("title") || "").trim();
          const href = (c.getAttribute("href") || "").trim();
          ctas.push({ label, href, at: chars });
        }
        walk(c, depth + 1);
      }
    }
  })(body, 0);
  const allText = runs.map((r) => r.text).join(" ");
  const thin = chars < THIN_TEXT && scripts.length > 0;

  // --- trust and Google
  if (url.protocol === "http:") add("no_https", finalUrl);
  if (noindex) add("noindex", robotsMeta.length ? "<meta name=\"robots\" content=\"noindex\">" : "X-Robots-Tag: " + robotsHeader);
  if (!title) add("no_title", "No <title> on the homepage");
  if (!desc) add("no_meta_desc", "No meta description");

  // --- embarrassing mistakes, straight from HindSited's text rules
  let copyright = null;
  for (const r of runs) {
    for (const hit of TR.scanText(r.text, now)) {
      if (["lorem", "template_text", "placeholder_contact", "code_error"].includes(hit.rule)) add(hit.rule, r.text.substr(hit.index, Math.max(hit.length, 1)));
    }
    let ctx = false, p = r.el, d = 0;
    while (p && d < 4) { if (PRICE_CTX.test((p.getAttribute?.("class") || "") + " " + (p.getAttribute?.("id") || ""))) { ctx = true; break; } p = p.parentNode; d++; }
    const zp = TR.zeroPrice(r.text, ctx);
    if (zp) add("zero_price", r.text.substr(zp.index, zp.length));
    const cy = TR.copyrightYear(r.text);
    if (cy && (!copyright || cy.year > copyright.year)) copyright = { year: cy.year, text: r.text.substr(cy.index, cy.length) };
  }
  // "©" and the year can sit in different elements: fall back to the joined text
  if (!copyright) { const cy = TR.copyrightYear(allText); if (cy) copyright = { year: cy.year, text: allText.substr(cy.index, cy.length) }; }
  const nowYear = new Date(now).getUTCFullYear();
  // Outreach only calls a footer "out of date" once it's more than a year behind (a January site still saying last year is normal).
  if (copyright && copyright.year > 1990 && copyright.year < nowYear - 1) add("old_copyright", copyright.text, { year: copyright.year, current: nowYear });

  // --- getting customers (skipped on script-built pages: missing from the HTML isn't missing from the page)
  const phoneText = (allText.match(TR.R.phone) || [])[0] || "";
  const fakePhone = phoneText && TR.R.placeholder_phone.test(phoneText);
  const reviews = TR.R.reviews.test(allText) || /aggregateRating|"@type"\s*:\s*"Review"/i.test(jsonLd) || REVIEW_WIDGET.test(widgetSrc);
  const topCta = ctas.some((c) => c.at <= FOLD_CHARS && (/^(?:tel|mailto|sms):/i.test(c.href) || CTA_TEXT.test(c.label) || CTA_TEXT.test(c.href)));
  if (!thin) {
    if (phoneText && !fakePhone && telLinks.length === 0) add("no_tap_to_call", phoneText);
    if (!topCta) add("no_cta_fold", "No call, book, quote or contact button near the top of the homepage");
    if (!reviews) add("no_reviews_home", "No reviews, ratings or testimonials on the homepage");
  }

  const facts = {
    title, description: desc, https: url.protocol === "https:", noindex, thinHtml: thin, textChars: chars,
    telLinks: telLinks.length, phoneShown: !!phoneText, reviews, topCta, copyrightYear: copyright ? copyright.year : null,
    platform: platformOf(html, generator, widgetSrc),
  };
  return { findings, facts };
}

// Which builder or shop platform made the site (used to word the pitch and by LazyLeads' e-commerce scoring).
export function platformOf(html, generator = "", assets = "") {
  const h = String(html || "").slice(0, 400000), g = String(generator || "").toLowerCase(), a = String(assets || "");
  if (/cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i.test(h + a)) return "shopify";
  if (/woocommerce/i.test(h + g)) return "woocommerce";
  if (/wix\.com|wixstatic\.com/i.test(h + a) || g.includes("wix")) return "wix";
  if (/squarespace/i.test(h + a + g)) return "squarespace";
  if (/webflow/i.test(g) || /assets\.website-files\.com|webflow\.com/i.test(a)) return "webflow";
  if (/godaddy|img1\.wsimg\.com/i.test(h + a + g)) return "godaddy";
  if (/wp-content|wp-includes/i.test(h) || g.includes("wordpress")) return "wordpress";
  return null;
}

// ---------------------------------------------------------------- DNS (Cloudflare DNS-over-HTTPS, JSON form)
export const DNS_TYPE = { A: 1, CNAME: 5, MX: 15, TXT: 16 };
// One TXT answer comes back as quoted pieces ("v=spf1 include:a" " ~all"): join them.
export function txtValue(data) {
  const s = String(data || "").trim();
  const parts = s.match(/"((?:[^"\\]|\\.)*)"/g);
  return parts ? parts.map((p) => p.slice(1, -1).replace(/\\(.)/g, "$1")).join("") : s;
}
// A DoH JSON reply -> { ok, nx, values[] } for the asked-for record type only (CNAME hops are skipped).
export function parseDoh(reply, type) {
  if (!reply || typeof reply !== "object") return { ok: false, nx: false, values: [] };
  const want = DNS_TYPE[type];
  const values = (Array.isArray(reply.Answer) ? reply.Answer : []).filter((a) => a && a.type === want).map((a) => (type === "TXT" ? txtValue(a.data) : String(a.data || "").trim()));
  return { ok: reply.Status === 0 || reply.Status === 3, nx: reply.Status === 3, values };
}
// MX lines look like "10 aspmx.l.google.com." -> host names, lowest priority first.
export function mxHosts(values) {
  return values.map((v) => { const m = /^(\d+)\s+(\S+?)\.?$/.exec(String(v).trim()); return m ? { pri: +m[1], host: m[2].toLowerCase() } : null; })
    .filter(Boolean).sort((a, b) => a.pri - b.pri).map((x) => x.host);
}
export function mailProvider(hosts) {
  const all = hosts.join(" ");
  if (/(?:^|\.)google(?:mail)?\.com\b|aspmx\.l\.google/i.test(all)) return "google";
  if (/protection\.outlook\.com|outlook\.com|office365/i.test(all)) return "microsoft";
  if (/zoho\./i.test(all)) return "zoho";
  if (/secureserver\.net/i.test(all)) return "godaddy";
  return hosts.length ? "other" : null;
}
// Pulls the email-protection picture together from the three lookups.
// Any lookup that failed (null) makes that part "unknown" rather than "missing", so a DNS hiccup never turns into a claim.
export function emailAuth({ domain, mx = null, txt = null, dmarc = null }) {
  const hosts = mx && mx.ok ? mxHosts(mx.values) : [];
  const spfRecord = txt && txt.ok ? txt.values.find((v) => /^v=spf1\b/i.test(v)) || null : null;
  const dmarcRecord = dmarc && dmarc.ok ? dmarc.values.find((v) => /^v=dmarc1\b/i.test(v)) || null : null;
  const policy = dmarcRecord ? ((/(?:^|;)\s*p\s*=\s*(\w+)/i.exec(dmarcRecord) || [])[1] || "").toLowerCase() || null : null;
  return {
    domain,
    checked: !!(mx && mx.ok && txt && txt.ok && dmarc && dmarc.ok),
    receivesEmail: mx && mx.ok ? hosts.length > 0 : null,
    provider: mailProvider(hosts),
    mx: hosts.slice(0, 4),
    hasSpf: txt && txt.ok ? !!spfRecord : null,
    spf: spfRecord ? clip(spfRecord, 200) : null,
    hasDmarc: dmarc && dmarc.ok ? !!dmarcRecord : null,
    dmarcPolicy: policy,
  };
}
// Email findings only count when the domain actually receives email and the lookup really answered.
export function emailFindings(auth) {
  const out = [];
  if (!auth || auth.receivesEmail !== true) return out;
  if (auth.hasDmarc === false) out.push({ rule: "no_dmarc", evidence: "_dmarc." + auth.domain + " has no DMARC record", extra: { domain: auth.domain, provider: auth.provider } });
  if (auth.hasSpf === false) out.push({ rule: "no_spf", evidence: auth.domain + " has no SPF record", extra: { domain: auth.domain, provider: auth.provider } });
  return out;
}

// Same rule HindSited's full report uses: under 50 is slow, 50-74 is "could be faster".
export function speedFinding(score) {
  if (score == null || !Number.isFinite(+score)) return null;
  const s = Math.round(+score);
  if (s < 50) return { rule: "slow_mobile", evidence: "Google phone speed score: " + s + "/100", extra: { score: s }, weight: RULES.slow_mobile.weight };
  if (s < 75) return { rule: "slow_mobile", evidence: "Google phone speed score: " + s + "/100", extra: { score: s }, weight: 5 };
  return null;
}

// ---------------------------------------------------------------- plain-English email hooks
// One factual sentence per finding, written to the business owner. Only states what was found.
export function emailHook(f, { host = "" } = {}) {
  const ev = quoteSafe(f.evidence), x = f.extra || {}, site = host || "your site";
  switch (f.rule) {
    case "site_down": return `When I tried to open ${site}, it didn't load, so anyone looking you up right now may be hitting the same dead end.`;
    case "http_error": return `When I opened ${site}, the homepage came back as an error page${x.status ? ` (${x.status})` : ""} instead of your site.`;
    case "no_https": return `${cap(site)} loads without a secure connection, so phones and browsers label it "Not secure" before visitors see anything.`;
    case "noindex": return `Your homepage has a "noindex" tag, which tells Google not to show it in search results.`;
    case "code_error": return `There's a raw code error showing on your homepage ('${ev}'), which makes the site look broken.`;
    case "placeholder_contact": return `Your homepage shows '${ev}' as contact info, which looks like template placeholder text, so anyone who tries it can't reach you.`;
    case "lorem": return `There's leftover "lorem ipsum" placeholder text visible on your homepage.`;
    case "zero_price": return `Something on your homepage is showing a price of ${ev || "$0"}, which reads like a mistake to anyone ready to buy.`;
    case "template_text": return `Your homepage still shows template wording ('${ev}') that was meant to be replaced.`;
    case "slow_mobile": return `Google's own speed test gives your homepage ${x.score}/100 on phones, and slow pages lose visitors before they load.`;
    case "no_tap_to_call": return `Your phone number (${ev}) is on your homepage, but it can't be tapped to call on a phone.`;
    case "no_cta_fold": return `On a phone, the top of your homepage doesn't have a clear button to call, book or ask for a quote.`;
    case "no_title": return `Your homepage has no page title, so Google and browser tabs have nothing to show for it.`;
    case "no_meta_desc": return `Your homepage has no description set for Google, so search results show whatever text Google picks.`;
    case "no_reviews_home": return `I couldn't find any reviews or testimonials on your homepage, which is usually the first thing new customers look for.`;
    case "old_copyright": return `The footer on ${site} still says ${ev || "© " + x.year}, which can make visitors wonder if the business is still active.`;
    case "no_dmarc": return `Your email domain (${x.domain || "your domain"}) has no DMARC record, which makes it easier for someone to send email that pretends to come from you.`;
    case "no_spf": return `Your email domain (${x.domain || "your domain"}) has no SPF record, so your real emails are more likely to land in spam.`;
    default: { const r = ruleInfo(f.rule); return r ? r.title + "." : ""; }
  }
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ---------------------------------------------------------------- the response
// Turns raw findings (+ speed + email lookups) into the ranked list LazyLeads shows and emails.
export function rankIssues(findings, { host = "", limit = 5 } = {}) {
  const out = [];
  for (const f of findings) {
    const r = ruleInfo(f.rule); if (!r) continue;
    const weight = f.weight != null ? f.weight : r.weight;
    out.push({ rule: f.rule, category: r.cat, weight, severity: severityOf(weight), plainEnglish: r.title, evidence: f.evidence || "", emailHook: emailHook(f, { host }) });
  }
  const order = (rule) => { const i = MINI_RULES.indexOf(rule); return i < 0 ? 99 : i; };
  out.sort((a, b) => b.weight - a.weight || order(a.rule) - order(b.rule));
  return out.slice(0, limit);
}

// entry = what's cached for one site: { url, finalUrl, at, reachable, findings, facts, emailAuth, speed: {state, score} }
// The phone screenshot as the app sees it: "pending" while it is being taken, then "done" with its address, or "error"/"none".
export function shotView(sh, base) {
  if (!sh || !sh.state) return { state: "none" };
  if (sh.state === "done" && /^[a-f0-9]{24}$/.test(sh.id || "")) return { state: "done", url: String(base).replace(/\/$/, "") + "/shot/" + sh.id + ".jpg", at: sh.at };
  return { state: sh.state === "pending" ? "pending" : "error" };
}
export function summarize(entry, { fullScanBase = "https://hindsited.com", cached = false } = {}) {
  const host = hostOf(entry.finalUrl || entry.url);
  const all = [...(entry.findings || []), ...emailFindings(entry.emailAuth)];
  const sp = entry.speed || {};
  const sf = sp.state === "done" ? speedFinding(sp.score) : null;
  if (sf) all.push(sf);
  return {
    url: entry.url,
    finalUrl: entry.finalUrl || entry.url,
    reachable: entry.reachable !== false,
    mobileSpeedScore: sp.state === "done" && Number.isFinite(sp.score) ? sp.score : null,
    speedPending: sp.state === "pending",
    hasDmarc: entry.emailAuth ? entry.emailAuth.hasDmarc : null,
    emailAuth: entry.emailAuth || null,
    platform: entry.facts ? entry.facts.platform : null,
    thinHtml: !!(entry.facts && entry.facts.thinHtml),
    topIssues: rankIssues(all, { host }),
    issueCount: all.length,
    fullScanUrl: fullScanBase.replace(/\/$/, "") + "/?scan=" + encodeURIComponent(entry.url),
    looks: entry.looks || null,
    shot: shotView(entry.shot, fullScanBase),
    quickUrl: entry.shot && entry.shot.state === "done" && /^[a-f0-9]{24}$/.test(entry.shot.id || "") ? fullScanBase.replace(/\/$/, "") + "/q/" + entry.shot.id : "",
    checkedAt: entry.at,
    cached,
  };
}
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

// Email lookups only make sense for a domain the business owns, not a builder's shared one (you.wixsite.com).
const SECOND_LEVEL = /^(?:co|com|org|net|gov|ac|edu|ltd|plc|nom|gen|qc|on|bc|ab)$/;
export function ownsDomain(siteKeyValue) {
  const p = String(siteKeyValue || "").split(".");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(siteKeyValue)) return false;
  return p.length === 2 || (p.length === 3 && SECOND_LEVEL.test(p[1]) && p[2].length === 2);
}

// Cache: a reachable site is reused for 24 hours, a failed check for 1 hour (it may just have been a blip).
export const CACHE_MS = 24 * 3600 * 1000, FAIL_CACHE_MS = 3600 * 1000, SPEED_RETRY_MS = 3 * 60 * 1000;
export function cacheFresh(entry, now = Date.now()) {
  if (!entry || !entry.at) return false;
  const age = now - Date.parse(entry.at);
  return age >= 0 && age < (entry.reachable === false ? FAIL_CACHE_MS : CACHE_MS);
}
// The cache ignores "www.", a trailing slash, letter case of the host and any #fragment.
export function cacheId(href) {
  const u = new URL(href); u.hash = "";
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = (u.pathname || "/").replace(/\/+$/, "") || "/";
  return u.protocol + "//" + host + (u.port ? ":" + u.port : "") + path + (u.search || "");
}
export const cacheKey = (href) => "m/" + crypto.createHash("sha256").update(cacheId(href)).digest("hex").slice(0, 40);
