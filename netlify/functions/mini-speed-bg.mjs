// Background half of the mini-audit (up to 15 min): runs Google's phone speed
// test for one cached mini-audit and saves the score into it. Started only by
// /api/mini-audit with the app's own secret.
import { miniAudits, appSecret } from "../lib/store.mjs";
import { pageSpeed } from "../lib/speed.mjs";

export default async (req) => {
  if (req.headers.get("x-hs-key") !== (await appSecret())) return;
  const key = (new URL(req.url).searchParams.get("key") || "").replace(/[^a-z0-9/]/gi, "").slice(0, 60);
  if (!/^m\/[a-f0-9]{40}$/.test(key)) return;
  const store = miniAudits();
  const entry = await store.get(key, { type: "json" });
  if (!entry || !entry.speed || entry.speed.state !== "pending") return;
  const res = await pageSpeed(entry.finalUrl || entry.url, "mobile", Netlify.env.get("PSI_KEY"));
  const score = res && res.scores ? res.scores.performance : null;
  // re-read so a newer check of the same site is never overwritten by this older result
  const now = await store.get(key, { type: "json" });
  if (!now || now.at !== entry.at) return;
  now.speed = Number.isFinite(score) ? { state: "done", score, at: new Date().toISOString() } : { state: "error", error: (res && res.error) || "failed", at: new Date().toISOString() };
  await store.setJSON(key, now);
};

export const config = { path: "/api/mini-speed-bg", background: true };
