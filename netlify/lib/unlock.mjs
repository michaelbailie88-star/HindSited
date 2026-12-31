// One place that turns a paid HindSited plan checkout into an unlocked plan.
// Used by the return page (/api/checkout/done), the next visit to the site (/api/me)
// and the Stripe webhook, so a buyer who pays and never returns is still unlocked. Safe to run twice:
// the session id is recorded in user.payments and a repeat does nothing.
import crypto from "node:crypto";
import { getUser, saveUser, newUser } from "./store.mjs";
import { track, isOwner } from "./events.mjs";
import { stripe } from "./stripe.mjs";

export const isPaidPlanSession = (s) => {
  const md = (s && s.metadata) || {};
  return md.app === "hindsited" && s.status === "complete" && ["paid", "no_payment_required"].includes(s.payment_status);
};

// returns { state: "unlocked" | "already" | "ignored" | "no-email", plan }
export async function applyPlanSession(s) {
  if (!isPaidPlanSession(s)) return { state: "ignored" };
  const md = s.metadata || {};
  const sid = s.id;
  const email = (md.email || s.client_reference_id || "").toLowerCase();
  if (!email) return { state: "no-email" };
  const user = (await getUser(email)) || newUser(email);
  user.payments = user.payments || [];
  if (user.payments.includes(sid)) return { state: "already", plan: md.plan };
  user.payments.push(sid);
  if (s.mode === "subscription" && s.subscription) {
    user.subs = (user.subs || []).filter((x) => x.id !== s.subscription);
    user.subs.push({ id: s.subscription, plan: md.plan, qty: 1, status: "active", checkedAt: new Date().toISOString(), since: new Date().toISOString() });
  } else {
    user.lifetime = user.lifetime || [];
    user.lifetime.push({ plan: md.plan, session: sid, at: new Date().toISOString() });
  }
  if (s.customer && !user.customer) user.customer = s.customer;
  await saveUser(user);
  if (!isOwner(email)) await track("paid", { tag: (md.plan || "plan") + "-" + (s.mode === "subscription" ? "month" : "once") });
  return { state: "unlocked", plan: md.plan };
}

// Checkouts this person started and never came back from: ask Stripe about each one, unlock the paid ones, forget the expired ones.
// Runs when they next open the site. An open or still-processing one stays on the list. Returns the up-to-date user.
export async function settlePending(user) {
  const left = [];
  for (const sid of user.pending) {
    let s; try { s = await stripe("GET", "/checkout/sessions/" + encodeURIComponent(sid)); } catch { left.push(sid); continue; } // Stripe can't be reached: try again next time
    if (isPaidPlanSession(s)) await applyPlanSession(s);
    else if (s.status !== "expired") left.push(sid);
  }
  const now = (await getUser(user.email)) || user;
  if (left.length !== user.pending.length) { now.pending = left; await saveUser(now); }
  return now;
}

// Stripe-Signature: "t=timestamp,v1=hexsig[,v1=...]"; signed payload is `${t}.${rawBody}` (HMAC-SHA256).
export function verifySignature(raw, header, secret, nowMs = Date.now(), toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.create(null), v1 = [];
  for (const p of String(header).split(",")) { const i = p.indexOf("="); if (i < 1) continue; const k = p.slice(0, i).trim(), v = p.slice(i + 1).trim(); if (k === "v1") v1.push(v); else parts[k] = v; }
  const t = Number(parts.t);
  if (!t || Math.abs(nowMs / 1000 - t) > toleranceSec || !v1.length) return false;
  const want = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest();
  return v1.some((h) => /^[0-9a-f]{64}$/i.test(h) && crypto.timingSafeEqual(Buffer.from(h, "hex"), want));
}
