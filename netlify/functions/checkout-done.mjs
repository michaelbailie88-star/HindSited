// Stripe sends the buyer here after paying. The session is read back from
// Stripe and only a completed, paid session unlocks anything (once).
import { stripe } from "../lib/stripe.mjs";
import { applyPlanSession } from "../lib/unlock.mjs";

export default async (req) => {
  const u = new URL(req.url);
  const sid = (u.searchParams.get("sid") || "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 200);
  const ret = (u.searchParams.get("back") || "").match(/^\/r\/[a-f0-9-]{20,40}$/i);
  const back = (q) => Response.redirect(u.origin + (ret && /success/.test(q) ? ret[0] : "/account") + q, 302);
  if (!sid) return back("?checkout=error");
  let s;
  try { s = await stripe("GET", "/checkout/sessions/" + sid); } catch { return back("?checkout=error"); }
  const md = s.metadata || {};
  const r = await applyPlanSession(s);
  if (r.state === "ignored") return back("?checkout=pending");
  if (r.state === "no-email") return back("?checkout=error");
  return back("?checkout=success&plan=" + encodeURIComponent(md.plan || ""));
};

export const config = { path: "/api/checkout/done", method: "GET" };
