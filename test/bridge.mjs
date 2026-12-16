// "Find businesses like this": the LazyLeads button shows on a report only for the account that ran it.
// It never shows to someone else opening the same report (the business owner), and never in print.
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { serve } from "./run.mjs";
import { freshIp, signUp } from "./helpers.mjs";
process.env.HS_ALLOW_LOCAL = "1";
const { startDev } = await import("./dev.mjs");
const here = path.dirname(fileURLToPath(import.meta.url));
const fx = await serve(path.join(here, "fixtures", "bad"), 8101);
const dev = await startDev(8100);
const BASE = "http://127.0.0.1:8100";
const b = await puppeteer.launch({ executablePath: process.env.HS_LOCAL_CHROME, headless: true, args: ["--no-sandbox"] });
let fail = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fail++; };
const errors = [];
async function page(w = 1000) { const p = await (await b.createBrowserContext()).newPage(); await p.setViewport({ width: w, height: 900 }); await freshIp(p); p.on("pageerror", (e) => errors.push(e.message)); return p; }

const me = await page();
await signUp(me, BASE, { email: "bridge@example.com" });
await me.goto(BASE + "/"); await me.waitForSelector("#url");
await me.type("#url", "127.0.0.1:8101"); await me.click("#go");
await me.waitForSelector(".rep-head", { timeout: 120000 });
const rid = new URL(me.url()).pathname.split("/").pop();
const info = await me.evaluate(() => { const a = document.querySelector("#bridge #bridgeGo"); return a ? { href: a.href, text: a.textContent.trim(), target: a.target, rel: a.rel, h: a.getBoundingClientRect().height, noPrint: document.querySelector("#bridge").classList.contains("no-print"), after: !!document.querySelector("#rival + #bridge") } : null; });
ok(!!info, "the account that ran the check sees the button");
ok(info && info.href === "https://lazyleads.net/app/?from=hindsited" && /Find businesses like this/.test(info.text), "button text and link are right");
ok(info && info.target === "_blank" && /noopener/.test(info.rel), "opens in a new tab, safely");
ok(info && info.h >= 44, "tap target is at least 44px tall");
ok(info && info.noPrint && info.after, "hidden when printed, sits right under the comparison box");
let sent = []; await me.setRequestInterception(true);
me.on("request", (r) => { if (r.url().includes("/api/event")) sent.push(r.postData() || ""); r.continue(); });
await me.evaluate(() => document.querySelector("#bridgeGo").addEventListener("click", (e) => e.preventDefault(), { once: true }));
await me.click("#bridgeGo"); await new Promise((r) => setTimeout(r, 600));
ok(sent.some((s) => /bridge_click/.test(s)), "the click is counted as bridge_click");
await me.screenshot({ path: path.join(here, "out", "bridge.png"), clip: await me.$eval("#bridge", (e) => { const r = e.getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height + 20 }; }) }).catch(() => {});

// someone else opening the same report (for example the business owner) does not see it
const other = await page();
await other.goto(BASE + "/r/" + rid); await other.waitForSelector(".rep-head", { timeout: 60000 });
ok(!(await other.$("#bridge")), "another visitor to the same report does not see the button");
ok(await other.$("#rival") !== null, "the rest of the report is unchanged for them");

// a phone-width check
await me.setViewport({ width: 380, height: 800 }); await me.goto(BASE + "/r/" + rid); await me.waitForSelector("#bridge");
ok(await me.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling at 380px");
ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors[0] : ""));
await b.close(); fx.close(); await dev.close?.();
console.log(fail ? "FAILED " + fail : "ALL PASSED"); process.exit(fail ? 1 : 0);
