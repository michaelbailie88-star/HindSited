// Phone screenshot of a homepage that LazyLeads asked HindSited to check. One picture per check, taken in the
// background, stored in Blobs under an unguessable id, served at /shot/<id>.jpg and deleted after 90 days.
import crypto from "node:crypto";

export const SHOT_MS = 90 * 24 * 3600 * 1000;
export const SHOT_RETRY_MS = 3 * 60 * 1000;
export const SHOT_ID_RE = /^[a-f0-9]{24}$/;
export const newShotId = () => crypto.randomBytes(12).toString("hex");
export const imgKey = (id) => "s/" + id;
export const cntKey = (id) => "c/" + id;
export const qKey = (id) => "q/" + id; // points a picture id back at its cached check, for the public quick report at /q/<id>
export const shotExpired = (at, now = Date.now()) => { const t = Date.parse(at); return !Number.isFinite(t) || now - t > SHOT_MS; };
export const shotUrl = (base, id) => String(base).replace(/\/$/, "") + "/shot/" + id + ".jpg";

// Hides the cookie and consent banners that would otherwise cover the top of the page.
export const HIDE_BANNERS_CSS = `#onetrust-banner-sdk,#onetrust-consent-sdk,#CybotCookiebotDialog,#cookiebanner,#cookie-banner,#cookie-notice,#cookie-law-info-bar,#cmpbox,.cc-window,.cc-banner,.cookie-banner,.cookie-notice,.cookie-consent,.cookieconsent,.gdpr-banner,.truste_box_overlay,[id*="cookie-consent" i],[class*="cookie-banner" i],[class*="consent-banner" i],[aria-label*="cookie" i][role="dialog"]{display:none!important}`;

// Takes the picture. Returns a JPEG Buffer, or null when the page did not load or came out blank. Never throws.
export async function captureShot(browser, href) {
  let page;
  try {
    page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
    await page.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 HindSited/1.0");
    const res = await page.goto(href, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => null);
    if (!res || res.status() >= 400) return null;
    await page.addStyleTag({ content: HIDE_BANNERS_CSS }).catch(() => {});
    await new Promise((r) => setTimeout(r, 2500));
    await page.addStyleTag({ content: HIDE_BANNERS_CSS }).catch(() => {});
    const buf = await page.screenshot({ type: "jpeg", quality: 72, clip: { x: 0, y: 0, width: 390, height: 844 } });
    const b = Buffer.from(buf);
    return b.length > 4000 ? b : null; // a few KB means an empty white page
  } catch (e) { console.error("shot failed", String(e && e.message).slice(0, 160)); return null; }
  finally { if (page) await page.close().catch(() => {}); }
}
