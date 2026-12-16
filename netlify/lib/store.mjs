// Persistent data in Netlify Blobs (free, no extra service): users, reports,
// one-free-scan claims, and the app's signing secret.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

// HS_LOCAL_BLOBS=1 (tests only): an in-memory stand-in with the same calls.
const mem = new Map();
function memStore(name) {
  const m = mem.get(name) || new Map(); mem.set(name, m);
  const meta = mem.get(name + "#meta") || new Map(); mem.set(name + "#meta", meta); // tests only: metadata set alongside a value
  return {
    async get(k, o = {}) { if (!m.has(k)) return null; const v = m.get(k); if (Buffer.isBuffer(v)) return o.type === "arrayBuffer" ? v.buffer.slice(v.byteOffset, v.byteOffset + v.length) : v.toString(); return o.type === "json" ? JSON.parse(v) : v; },
    async set(k, v, o = {}) { if (o.onlyIfNew && m.has(k)) return { modified: false }; m.set(k, ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? Buffer.from(v) : String(v)); if (o.metadata) meta.set(k, o.metadata); return { modified: true }; },
    async getWithMetadata(k, o = {}) { if (!m.has(k)) return null; return { data: await this.get(k, o), metadata: meta.get(k) || {} }; },
    async getMetadata(k) { return m.has(k) ? { metadata: meta.get(k) || {} } : null; },
    async setJSON(k, v, o = {}) { return this.set(k, JSON.stringify(v), o); },
    async delete(k) { m.delete(k); meta.delete(k); },
    async list(o = {}) { return { blobs: [...m.keys()].filter((k) => !o.prefix || k.startsWith(o.prefix)).map((key) => ({ key })) }; }
  };
}
const S = (name) => (process.env.HS_LOCAL_BLOBS === "1" ? memStore(name) : getStore({ name, consistency: "strong" }));
export const users = () => S("users");
export const reports = () => S("reports");
export const claims = () => S("free-claims");
// Review Booster and Quote Calculator were removed. These stores only exist so deleting an account still wipes any old data.
export const kits = () => S("kits");
export const calcs = () => S("calcs");
export const leads = () => S("leads");
export const miniAudits = () => S("mini-audits");
export const miniShots = () => S("mini-shots"); // phone screenshots of homepages checked from LazyLeads (kept 90 days)
const config = () => S("config");

let cachedSecret = null;
// One random secret, created on first use and kept forever.
export async function appSecret() {
  if (cachedSecret) return cachedSecret;
  const c = config();
  let s = await c.get("secret");
  if (!s) {
    await c.set("secret", crypto.randomBytes(32).toString("hex"), { onlyIfNew: true });
    s = await c.get("secret");
  }
  cachedSecret = s;
  return s;
}

const userKey = (email) => "u/" + crypto.createHash("sha256").update(email.toLowerCase()).digest("hex");
export async function getUser(email) {
  return (await users().get(userKey(email), { type: "json" })) || null;
}
export async function saveUser(u) {
  u.updatedAt = new Date().toISOString();
  await users().setJSON(userKey(u.email), u);
  return u;
}
export function newUser(email) {
  return { email: email.toLowerCase(), plan: "free", createdAt: new Date().toISOString(), freeUsed: null, businesses: [], usage: { month: "", scans: 0 }, reports: [] };
}
export const OWNER_EMAILS = ["thelazycreatorco@gmail.com", "michaelbailie88@icloud.com"];
// Unlimited Owner plan (businesses, scans, white-label) but none of the owner-only admin pages (funnel, builds, review moderation).
export const UNLIMITED_EMAILS = ["tatiannamay87@gmail.com"];
export const reviewsStore = () => S("site-reviews");
export const counters = () => S("counters");
export const events = () => S("events");
export const cards = () => S("share-cards");
// One-way fingerprint for abuse records (free-scan / free-kit claims, daily
// limits): lets us recognise a repeat without keeping the email or IP itself.
export async function fingerprint(value) {
  return crypto.createHmac("sha256", await appSecret()).update(String(value).toLowerCase()).digest("hex").slice(0, 32);
}
export async function deleteUser(email) { await users().delete(userKey(email)); }
