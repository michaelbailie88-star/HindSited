// GET /live/<id>: the moving version of a design whose picture is /shot/<id>.jpg, opened from an outreach email. The page was built by LazyLeads'
// server. It has no scripts, and the headers below make sure nothing in it can run, submit or reach anywhere but its photos and fonts.
// Always marked as a concept, never indexed, gone after 90 days with its picture.
import { miniShots } from "../lib/store.mjs";
import { SHOT_ID_RE, pageKey, shotExpired } from "../lib/shot.mjs";

export const LIVE_CSP = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https://lazyleads.net https://www.lazyleads.net; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox";
const NOTE = `<style>.hs-note{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:99;padding:6px 13px;border-radius:99px;background:rgba(8,10,14,.82);color:#fff;font:600 12px/1.3 system-ui,sans-serif;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.3)}.hero header{padding-top:46px!important}@media(min-width:900px){.hero header{padding-top:52px!important}}</style><p class="hs-note">Design concept, not the official website</p>`;
const GONE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Preview ended</title><body style="font:18px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center"><p>This design preview has ended. Reply to the email you got and ask for a fresh one.</p></body></html>`;
const headers = { "content-type": "text/html; charset=utf-8", "content-security-policy": LIVE_CSP, "cache-control": "no-cache", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" };
export default async (req) => {
  const id = (new URL(req.url).pathname.match(/^\/live\/([a-f0-9]{24})$/) || [])[1], none = () => new Response(GONE, { status: 404, headers });
  if (!id || !SHOT_ID_RE.test(id)) return none();
  const st = miniShots(), got = await st.getWithMetadata(pageKey(id), { type: "text" }).catch(() => null);
  if (!got || !got.data) return none();
  if (shotExpired(got.metadata && got.metadata.at)) { await st.delete(pageKey(id)).catch(() => {}); return none(); }
  return new Response(got.data.replace("</body>", NOTE + "</body>"), { headers });
};

export const config = { path: "/live/*", method: ["GET", "HEAD"], rateLimit: { action: "rate_limit", windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] } };
