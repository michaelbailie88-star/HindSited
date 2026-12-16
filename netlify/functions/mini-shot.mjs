// GET /shot/<id>.jpg: the phone screenshot used in a LazyLeads email and card. Public, unguessable address.
// ?m=e marks a load that came from an email (counted per picture: how many times and when it was first and last opened).
// A picture is gone 90 days after it was taken.
import { miniShots } from "../lib/store.mjs";
import { SHOT_ID_RE, imgKey, cntKey, shotExpired } from "../lib/shot.mjs";

const NF = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
export default async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return NF();
  const u = new URL(req.url);
  const id = (u.pathname.match(/^\/shot\/([a-f0-9]{24})\.jpg$/) || [])[1];
  if (!id || !SHOT_ID_RE.test(id)) return NF();
  const st = miniShots();
  const got = await st.getWithMetadata(imgKey(id), { type: "arrayBuffer" }).catch(() => null);
  if (!got || !got.data) return NF();
  if (shotExpired(got.metadata && got.metadata.at)) { await st.delete(imgKey(id)).catch(() => {}); await st.delete(cntKey(id)).catch(() => {}); return NF(); }
  if (u.searchParams.get("m") === "e" && req.method === "GET") {
    try { const c = (await st.get(cntKey(id), { type: "json" })) || { email: 0, first: "", last: "" }; const t = new Date().toISOString(); c.email++; c.first = c.first || t; c.last = t; await st.setJSON(cntKey(id), c); } catch {}
  }
  return new Response(req.method === "HEAD" ? null : got.data, { headers: { "content-type": "image/jpeg", "cache-control": "no-cache", "x-robots-tag": "noindex", "content-disposition": "inline" } });
};

export const config = { path: "/shot/*", method: ["GET", "HEAD"], rateLimit: { action: "rate_limit", windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] } };
