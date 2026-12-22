// Launches Chromium: the serverless build in production, a local binary in tests.
import puppeteer from "puppeteer-core";

const PACK = "https://github.com/Sparticuz/chromium/releases/download/v153.0.0/chromium-v153.0.0-pack.x64.tar";

export async function launchBrowser() {
  if (process.env.HS_LOCAL_CHROME) {
    return puppeteer.launch({ executablePath: process.env.HS_LOCAL_CHROME, headless: true, protocolTimeout: 40000, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  }
  const { default: chromium } = await import("@sparticuz/chromium-min");
  return puppeteer.launch({
    // Pure software compositing: emulated GPU (SwiftShader) made screenshots of
    // effect-heavy pages take 5-10s per screen; this takes well under 1s.
    args: chromium.args
      .filter((a) => !/^--(use-gl|use-angle|enable-unsafe-swiftshader|in-process-gpu|ignore-gpu-blocklist)/.test(a))
      .concat(["--disable-gpu", "--disable-gpu-compositing", "--disable-software-rasterizer"]),
    executablePath: await chromium.executablePath(PACK),
    headless: "shell",
    protocolTimeout: 40000,
    defaultViewport: { width: 390, height: 844 }
  });
}

// One browser kept open between pictures. A Netlify function that has just run is usually reused for the next call, so the
// slow part (downloading and starting Chromium, several seconds) is only paid the first time. Checked before each use and
// replaced after a while, because a long-running browser slowly eats memory.
const SHARED_MAX_USES = 40, SHARED_MAX_MS = 20 * 60 * 1000;
let shared = null;
async function healthy(b) {
  if (!b || !b.connected) return false;
  let t; const slow = new Promise((r) => { t = setTimeout(() => r(false), 1200); });
  return Promise.race([b.version().then(() => true, () => false), slow]).finally(() => clearTimeout(t));
}
export async function sharedBrowser() {
  if (shared) {
    const cur = shared, b = await cur.p.catch(() => null);
    if (cur.uses < SHARED_MAX_USES && Date.now() - cur.at < SHARED_MAX_MS && (await healthy(b))) { cur.uses++; return b; }
    if (shared === cur) { shared = null; if (b) b.close().catch(() => {}); }
  }
  if (!shared) shared = { p: launchBrowser(), at: Date.now(), uses: 0 };
  const cur = shared; cur.uses++;
  try { return await cur.p; } catch (e) { if (shared === cur) shared = null; throw e; }
}
export async function closeShared() { const cur = shared; shared = null; if (cur) { const b = await cur.p.catch(() => null); if (b) await b.close().catch(() => {}); } }
