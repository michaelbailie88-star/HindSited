// Phone screenshot of a homepage that LazyLeads asked HindSited to check. One picture per check, taken in the
// background, stored in Blobs under an unguessable id, served at /shot/<id>.jpg and deleted after 90 days.
import crypto from "node:crypto";

export const SHOT_MS = 90 * 24 * 3600 * 1000;
export const SHOT_RETRY_MS = 45 * 1000;        // a failed picture may be tried again after this
export const SHOT_STALE_MS = 60 * 1000;        // still "pending" after this = the run died, start another
export const SHOT_REUSE_MS = 24 * 3600 * 1000; // same as the check's own cache
export const SHOT_ID_RE = /^[a-f0-9]{24}$/;
export const newShotId = () => crypto.randomBytes(12).toString("hex");
export const imgKey = (id) => "s/" + id;
export const pageKey = (id) => "h/" + id; // the design itself, so its live page at /live/<id> can show it moving. Same life as its picture.
export const cntKey = (id) => "c/" + id;
export const qKey = (id) => "q/" + id; // points a picture id back at its cached check, for the public quick report at /q/<id>
export const recKey = (key) => "p/" + String(key).slice(2); // where the picture for one website stands: {state, startedAt, href, id, at, ms}. Kept apart from the check itself, so the picture can start first and neither overwrites the other.
export const shotExpired = (at, now = Date.now()) => { const t = Date.parse(at); return !Number.isFinite(t) || now - t > SHOT_MS; };
export const shotUrl = (base, id) => String(base).replace(/\/$/, "") + "/shot/" + id + ".jpg";

// Hides the cookie and consent banners that would otherwise cover the top of the page.
export const HIDE_BANNERS_CSS = `#onetrust-banner-sdk,#onetrust-consent-sdk,#CybotCookiebotDialog,#cookiebanner,#cookie-banner,#cookie-notice,#cookie-law-info-bar,#cmpbox,.cc-window,.cc-banner,.cookie-banner,.cookie-notice,.cookie-consent,.cookieconsent,.gdpr-banner,.truste_box_overlay,[id*="cookie-consent" i],[class*="cookie-banner" i],[class*="consent-banner" i],[aria-label*="cookie" i][role="dialog"]{display:none!important}`;

// Things that never show in a picture of the top of the page but slow it down: tracking, chat bubbles, video, maps.
const SKIP_HOSTS = ["google-analytics.com", "googletagmanager.com", "doubleclick.net", "googlesyndication.com", "googleadservices.com", "connect.facebook.net", "hotjar.com", "clarity.ms", "fullstory.com", "segment.io", "cdn.segment.com", "mixpanel.com", "intercom.io", "intercomcdn.com", "tawk.to", "crisp.chat", "js.drift.com", "driftt.com", "livechatinc.com", "tidio.co", "zdassets.com", "cookiebot.com", "onetrust.com", "cookielaw.org", "sentry.io", "player.vimeo.com"];
export const SKIP_URLS = [...SKIP_HOSTS.flatMap((h) => ["*://" + h + "/*", "*://*." + h + "/*"]), "*://www.facebook.com/tr*", "*://www.youtube.com/embed*", "*://www.google.com/recaptcha*", "*://www.google.com/maps/embed*", "*.mp4", "*.mp4?*", "*.webm", "*.webm?*", "*.m3u8*"];
const PRIVATE_URLS = ["*://localhost*", "*://127.*", "*://169.254.*", "*://192.168.*", "*://0.0.0.0*"];

// Runs inside the page: is the first screen finished? Its pictures and fonts are in and nothing has moved for a moment.
function foldState() {
  const vh = innerHeight, vw = innerWidth; let waiting = 0, shown = 0, sig = 0;
  for (const im of document.images) { const r = im.getBoundingClientRect(); if (r.width > 8 && r.height > 8 && r.top < vh && r.bottom > 0 && r.left < vw && r.right > 0) { if (im.complete) shown++; else waiting++; sig += Math.round(r.top + r.width); } }
  const text = (document.body ? document.body.innerText : "").trim().length;
  sig += text * 7 + Math.round(document.documentElement.scrollHeight);
  return { waiting, sig, some: shown > 0 || text > 40, text, fonts: !document.fonts || document.fonts.status === "loaded", ready: document.readyState };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("timeout")), ms); })]).finally(() => clearTimeout(t)); };

// Waits only as long as this page needs: most are finished well under a second after they arrive; a slow one gets up to maxMs.
export async function settle(page, { quietMs = 300, maxMs = 3500 } = {}) {
  const t0 = Date.now(); let last = null, since = 0;
  while (Date.now() - t0 < maxMs) {
    const s = await within(page.evaluate(foldState), 1200).catch(() => null), now = Date.now();
    if (s && (s.some || s.text) && s.fonts && !s.waiting && s.ready !== "loading") {
      if (s.sig !== last) { last = s.sig; since = now; }
      // scripts still arriving, or hardly anything on it yet? give those a little longer before calling it finished
      else if (now - since >= (s.ready === "complete" && s.some ? quietMs : quietMs * 3)) break;
    } else last = null;
    await sleep(70);
  }
  return Date.now() - t0;
}

// Takes the picture. Returns a JPEG Buffer, or null when the page did not load or came out blank. Never throws.
// times (optional) collects how long each part took.
export async function captureShot(browser, href, { times = {}, check = async () => {} } = {}) {
  let page;
  const t0 = Date.now();
  try {
    page = await browser.newPage(); // (separate browser contexts crash the serverless build of Chromium)
    const cdp = await page.createCDPSession();
    await Promise.all([
      page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true }),
      page.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 HindSited/1.0"),
      cdp.send("Network.enable").then(() => cdp.send("Network.clearBrowserCookies")).then(() => cdp.send("Network.setBlockedURLs", { urls: process.env.HS_ALLOW_LOCAL === "1" ? SKIP_URLS : [...SKIP_URLS, ...PRIVATE_URLS] })).catch(() => {}),
      cdp.send("Animation.enable").then(() => cdp.send("Animation.setPlaybackRate", { playbackRate: 12 })).catch(() => {}), // fade-ins finish at once
      page.evaluateOnNewDocument((css) => { const add = () => { const s = document.createElement("style"); s.textContent = css; (document.head || document.documentElement).append(s); }; if (document.documentElement) add(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); add(); } }).observe(document, { childList: true }); }, HIDE_BANNERS_CSS),
    ]);
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    let status = 0; page.on("response", (r) => { try { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) status = r.status(); } catch {} });
    const t1 = Date.now();
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 12000 }).catch(() => null); // too slow: whatever has arrived by now is still worth a picture
    times.load = Date.now() - t1;
    if (!status || status >= 400) return null;
    await check(page.url());
    times.settle = await settle(page);
    await page.addStyleTag({ content: HIDE_BANNERS_CSS }).catch(() => {}); // again, last: a site's own style sheet may have come after ours
    const t2 = Date.now();
    const buf = await within(page.screenshot({ type: "jpeg", quality: 72, optimizeForSpeed: true, captureBeyondViewport: false }), 8000);
    times.photo = Date.now() - t2;
    const b = Buffer.from(buf);
    return b.length > 4000 ? b : null; // a few KB means an empty white page
  } catch (e) { console.error("shot failed", String(e && e.message).slice(0, 160)); return null; }
  finally { times.total = Date.now() - t0; if (page) await within(page.close(), 2000).catch(() => {}); }
}

// Photographs a finished design (HTML that LazyLeads built) at the same phone size. No scripts run in it. Returns a JPEG Buffer or null.
export async function captureDesign(browser, html, { times = {} } = {}) {
  let page; const t0 = Date.now();
  try {
    page = await browser.newPage();
    const cdp = await page.createCDPSession();
    await Promise.all([
      page.setJavaScriptEnabled(false),
      page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true }),
      cdp.send("Network.enable").then(() => cdp.send("Network.setBlockedURLs", { urls: process.env.HS_ALLOW_LOCAL === "1" ? [] : PRIVATE_URLS })).catch(() => {}),
    ]);
    await page.setContent(html, { waitUntil: "networkidle0", timeout: 9000 }).catch(() => null); // photos and fonts; a slow one is not worth more than this
    const buf = Buffer.from(await within(page.screenshot({ type: "jpeg", quality: 80, optimizeForSpeed: true, captureBeyondViewport: false }), 8000));
    return buf.length > 4000 ? buf : null;
  } catch (e) { console.error("design shot failed", String(e && e.message).slice(0, 160)); return null; }
  finally { times.total = Date.now() - t0; if (page) await within(page.close(), 2000).catch(() => {}); }
}
