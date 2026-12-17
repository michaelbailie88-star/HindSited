// Background half of the mini-audit's screenshot: opens the homepage on a phone-sized screen, saves one picture and
// records its id in the cached mini-audit. Started only by /api/mini-audit with the app's own secret.
import { miniAudits, miniShots, appSecret } from "../lib/store.mjs";
import { assertPublicHost } from "../lib/guard.mjs";
import { launchBrowser } from "../lib/browser.mjs";
import { captureShot, newShotId, imgKey, cntKey, qKey } from "../lib/shot.mjs";

export default async (req) => {
  if (req.headers.get("x-hs-key") !== (await appSecret())) return;
  const key = (new URL(req.url).searchParams.get("key") || "").replace(/[^a-z0-9/]/gi, "").slice(0, 60);
  if (!/^m\/[a-f0-9]{40}$/.test(key)) return;
  const store = miniAudits();
  const entry = await store.get(key, { type: "json" });
  if (!entry || !entry.shot || entry.shot.state !== "pending" || entry.reachable === false) return;
  const finish = async (shot) => { // re-read so a newer check of the same site is never overwritten by this older result
    const now = await store.get(key, { type: "json" });
    if (!now || now.at !== entry.at) return;
    now.shot = shot; await store.setJSON(key, now);
  };
  let browser;
  try {
    const href = entry.finalUrl || entry.url;
    await assertPublicHost(new URL(href).hostname);
    browser = await launchBrowser();
    const buf = await captureShot(browser, href);
    if (!buf) return await finish({ state: "error", at: new Date().toISOString() });
    const id = newShotId(), at = new Date().toISOString();
    await miniShots().set(imgKey(id), buf, { metadata: { at } });
    await miniShots().setJSON(cntKey(id), { email: 0, first: "", last: "" });
    await miniShots().setJSON(qKey(id), { key, at }); // so /q/<id> (the public quick report) can find this check
    await finish({ state: "done", id, at });
  } catch (e) {
    console.error("mini-shot-bg", String(e && e.message).slice(0, 160));
    await finish({ state: "error", at: new Date().toISOString() }).catch(() => {});
  } finally { if (browser) await browser.close().catch(() => {}); }
};

export const config = { path: "/api/mini-shot-bg", background: true };
