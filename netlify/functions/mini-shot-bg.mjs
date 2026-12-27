// Background half of the mini-audit's screenshot: opens the homepage on a phone-sized screen, saves one picture and
// records where it is. Started only by /api/mini-audit with the app's own secret.
// ?warm=1 only gets the browser running, so the picture that follows doesn't have to wait for it.
import { miniShots, appSecret } from "../lib/store.mjs";
import { assertPublicHost } from "../lib/guard.mjs";
import { sharedBrowser } from "../lib/browser.mjs";
import { captureShot, captureDesign, newShotId, imgKey, pageKey, cntKey, qKey, recKey } from "../lib/shot.mjs";

export default async (req) => {
  if (req.headers.get("x-hs-key") !== (await appSecret())) return;
  const q = new URL(req.url).searchParams, t0 = Date.now();
  if (q.get("warm") === "1") { await sharedBrowser().catch((e) => console.error("warm", String(e && e.message).slice(0, 160))); console.log("mini-shot-bg warm", Date.now() - t0, "ms"); return; }
  const key = (q.get("key") || "").replace(/[^a-z0-9/]/gi, "").slice(0, 60);
  if (!/^m\/[a-f0-9]{40}$/.test(key)) return;
  const st = miniShots();
  const browserP = sharedBrowser(); browserP.catch(() => {}); // starts while the record is being read
  const rec = await st.get(recKey(key), { type: "json" });
  if (!rec || rec.state !== "pending" || !(rec.href || rec.html)) return;
  const finish = async (r) => { // re-read so a newer picture of the same site is never overwritten by this older one
    const now = await st.get(recKey(key), { type: "json" });
    if (now && now.startedAt === rec.startedAt) await st.setJSON(recKey(key), { startedAt: rec.startedAt, ...(rec.href ? { href: rec.href } : {}), ...r });
  };
  try {
    const host = (u) => assertPublicHost(new URL(u).hostname);
    if (rec.href) await host(rec.href);
    const browser = await browserP, times = { browser: Date.now() - t0 };
    const take = (b) => (rec.html ? captureDesign(b, rec.html, { times }) : captureShot(b, rec.href, { times, check: host }));
    let buf = await take(browser);
    if (!buf && !browser.connected) buf = await take(await sharedBrowser()); // the browser died mid-picture: once more with a new one
    const at = new Date().toISOString();
    if (!buf) return await finish({ state: "error", at });
    const id = newShotId();
    await Promise.all([
      st.set(imgKey(id), buf, { metadata: { at } }),
      st.setJSON(cntKey(id), { email: 0, first: "", last: "" }),
      rec.html ? st.set(pageKey(id), rec.html, { metadata: { at } }) : st.setJSON(qKey(id), { key, at }), // so /q/<id> (the public quick report) can find this check
    ]);
    times.all = Date.now() - t0;
    await finish({ state: "done", id, at, ms: times });
    console.log("mini-shot-bg", JSON.stringify(times), buf.length, "bytes");
  } catch (e) {
    console.error("mini-shot-bg", String(e && e.message).slice(0, 160));
    await finish({ state: "error", at: new Date().toISOString() }).catch(() => {});
  }
};

export const config = { path: "/api/mini-shot-bg", background: true };
