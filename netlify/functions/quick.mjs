// GET /q/<id>: the public Quick report a LazyLeads email links to. Read-only, no account, nothing to scan:
// it shows the phone picture, the speed score and the main problems that the quick check already saved.
// <id> is the unguessable id of the phone picture; the page lives as long as the picture (90 days).
import { miniAudits, miniShots } from "../lib/store.mjs";
import { SHOT_ID_RE, qKey, imgKey, shotExpired } from "../lib/shot.mjs";
import { summarize, hostOf } from "../lib/miniaudit.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LP_RE = /^[A-Za-z0-9_.\-]{1,500}$/;
const SEV = { high: ["Fix first", "#e5461d", "#fbe3da"], medium: ["Worth fixing", "#b86b00", "#f8ead2"], low: ["Minor", "#4a5363", "#e6e8ec"] };

export function quickPage(a, { origin, id, lp = "" }) {
  const host = hostOf(a.finalUrl || a.url) || "your site";
  const cta = `${origin}/?scan=${encodeURIComponent(a.url)}${lp ? "&lp=" + encodeURIComponent(lp) : ""}`;
  const score = a.mobileSpeedScore;
  const tone = score == null ? "#4a5363" : score >= 90 ? "#1d7347" : score >= 50 ? "#b86b00" : "#e5461d";
  const speed = score != null
    ? `<div class="score" style="color:${tone}">${score}<small>/100</small></div><p class="lab">Mobile speed, from Google's own speed test. ${score >= 90 ? "That's fast." : score >= 50 ? "Room to improve." : "Slow pages lose visitors before they load."}</p>`
    : `<div class="score" style="color:#4a5363">&hellip;</div><p class="lab">Google's speed test is still running for this site. Reload this page in a minute.</p>`;
  const issues = (a.topIssues || []).slice(0, 5).map((i) => {
    const [lbl, fg, bg] = SEV[i.severity] || SEV.low;
    return `<li><span class="sev" style="color:${fg};background:${bg}">${lbl}</span><b>${esc(i.plainEnglish)}</b>${i.emailHook ? `<p>${esc(i.emailHook)}</p>` : ""}</li>`;
  }).join("");
  const when = a.checkedAt ? new Date(a.checkedAt).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Toronto" }) : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(host)} on a phone | HindSited quick report</title><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f1ea;color:#14161b;font:16px/1.55 "Public Sans",system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:720px;margin:0 auto;padding:20px 16px 40px}.brand{font:800 20px/1 "Archivo","Arial Narrow",system-ui,sans-serif;letter-spacing:-.01em}.brand i{color:#e5461d;font-style:normal}
h1{font:800 clamp(26px,6vw,34px)/1.1 "Archivo","Arial Narrow",system-ui,sans-serif;margin:18px 0 6px;letter-spacing:-.02em}.sub{color:#3a3e47;margin:0 0 20px}
.card{background:#fffdf8;border:1px solid #d9d3c6;border-radius:14px;padding:18px;margin:0 0 16px;box-shadow:0 10px 30px -12px rgba(20,22,27,.18)}
.top{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap}.phone{width:170px;max-width:42%;border-radius:18px;border:6px solid #14161b;display:block}
.score{font:800 56px/1 "Archivo",system-ui,sans-serif}.score small{font-size:20px;color:#676b74}.lab{margin:6px 0 0;color:#3a3e47}
h2{font:800 20px/1.2 "Archivo",system-ui,sans-serif;margin:0 0 12px}ul{list-style:none;margin:0;padding:0}li{padding:12px 0;border-top:1px solid #ebe6db}li:first-child{border-top:0;padding-top:0}
li b{display:block;font-size:17px;line-height:1.3}li p{margin:6px 0 0;color:#3a3e47;font-size:15px}.sev{display:inline-block;font:700 11px/1 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;padding:4px 8px;border-radius:99px;margin:0 0 8px 0}
.cta{display:block;text-align:center;background:#14161b;color:#fff;text-decoration:none;font-weight:800;padding:16px 18px;border-radius:12px;margin:6px 0 10px}.fine{color:#676b74;font-size:13px;text-align:center;margin:0}
</style></head><body><div class="wrap">
<div class="brand">Hind<i>Sited</i></div>
<h1>${esc(host)} on a phone</h1><p class="sub">A free quick check of the homepage${when ? ", " + esc(when) : ""}. No sign-up and nothing to wait for.</p>
<div class="card"><div class="top"><img class="phone" src="${esc(origin)}/shot/${esc(id)}.jpg" alt="${esc(host)} homepage on a phone" width="170"><div style="flex:1;min-width:160px">${speed}</div></div></div>
${issues ? `<div class="card"><h2>What's holding it back</h2><ul>${issues}</ul></div>` : `<div class="card"><h2>What we found</h2><p style="margin:0">Nothing major stood out on the homepage in this quick check.</p></div>`}
<a class="cta" href="${esc(cta)}">Run the full 25-page mobile check, free &rarr;</a>
<p class="fine">This is a quick look at one public page. The full check goes through up to 25 pages and takes a little longer.</p>
</div></body></html>`;
}

const gone = (u) => Response.redirect(u.origin + "/", 302);
export default async (req) => {
  const u = new URL(req.url);
  const id = ((u.pathname.match(/^\/q\/([a-f0-9]{24})\/?$/) || [])[1] || "");
  if (!id || !SHOT_ID_RE.test(id)) return gone(u);
  const st = miniShots();
  const ptr = await st.get(qKey(id), { type: "json" }).catch(() => null);
  const img = await st.getWithMetadata(imgKey(id), { type: "arrayBuffer" }).catch(() => null);
  if (!ptr || !/^m\/[a-f0-9]{40}$/.test(ptr.key || "") || !img || !img.data || shotExpired(img.metadata && img.metadata.at)) return gone(u);
  const entry = await miniAudits().get(ptr.key, { type: "json" }).catch(() => null);
  if (!entry || entry.reachable === false) return gone(u);
  const lp = u.searchParams.get("lp") || "";
  const a = summarize(entry, { fullScanBase: u.origin, cached: true });
  return new Response(quickPage(a, { origin: u.origin, id, lp: LP_RE.test(lp) ? lp : "" }), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-robots-tag": "noindex, nofollow", "x-frame-options": "DENY" } });
};
export const config = { path: "/q/*", method: "GET", rateLimit: { action: "rate_limit", windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] } };
