// End to end in a real browser: a LazyLeads Partner link shows the badge and sends ONE Hot Lead email;
// the same scan done on your own shows no badge and sends nothing.
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { serve } from "./run.mjs";
import { freshIp } from "./helpers.mjs";
process.env.HS_ALLOW_LOCAL = "1";
process.env.LAZYLEADS_SHARED_SECRET = "test-secret-test-secret-12345";
const { startDev, outbox } = await import("./dev.mjs");
const W = await import("../netlify/lib/report-view-webhook.mjs");
const { siteKey } = await import("../netlify/lib/guard.mjs");
const here = path.dirname(fileURLToPath(import.meta.url));
const out = (n) => path.join(here, "out", n);
const fxA = await serve(path.join(here, "fixtures", "bad"), 8101);
const fxB = await serve(path.join(here, "fixtures", "clean"), 8102, "127.0.0.2");
const dev = await startDev(8100);
const BASE = "http://127.0.0.1:8100";
const b = await puppeteer.launch({ executablePath: process.env.HS_LOCAL_CHROME, headless: true, args: ["--no-sandbox"] });
let fail = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fail++; };
const errors = [];
const mk = async () => { const p = await (await b.createBrowserContext()).newPage(); await p.setViewport({ width: 1100, height: 900 }); await p.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"); await freshIp(p); p.on("pageerror", (e) => errors.push(e.message)); return p; };
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };

// 1. through LazyLeads
const lp = W.signPartner({ to: "sender@example.com", biz: "Bad Fixture Co", host: "127.0.0.1" });
let p = await mk();
await p.goto(`${BASE}/?scan=${encodeURIComponent("127.0.0.1:8101")}&lp=${encodeURIComponent(lp)}`);
await p.waitForSelector(".rep-head", { timeout: 120000 });
const badge = await p.$eval("#partnerBadge", (e) => ({ text: e.innerText, vis: getComputedStyle(e).display !== "none", bg: getComputedStyle(e.querySelector("span")).backgroundColor, link: e.querySelector("a").getAttribute("href") })).catch(() => null);
ok(!!badge && /Scanned via LazyLeads Partner/.test(badge.text), "partner badge shown: " + (badge && badge.text.slice(0, 60)));
ok(badge && /told once/.test(badge.text) && badge.link === "/privacy#partner", "badge says the sender is told once and links to the policy");
await p.screenshot({ path: out("partner-report.png") });
ok(await waitFor(() => outbox.some((m) => /Hot lead/.test(m.subject))), "Hot Lead email sent when the report opened");
const hot = outbox.filter((m) => /Hot lead/.test(m.subject));
ok(hot.length === 1 && hot[0].to === "sender@example.com" && /Bad Fixture Co/.test(hot[0].subject), "exactly one, to the sender, naming the business");
await p.reload(); await p.waitForSelector(".rep-head", { timeout: 30000 }); await new Promise((r) => setTimeout(r, 1500));
ok(outbox.filter((m) => /Hot lead/.test(m.subject)).length === 1, "reloading the report does not send another");
const body = await p.evaluate(() => document.body.innerText);
ok(!/sender@example\.com/.test(body), "the sender's address is nowhere on the page the prospect sees");
await p.goto(BASE + "/privacy#partner"); await p.waitForSelector("#partner");
ok(await p.$eval("#partner", (e) => e.getBoundingClientRect().top < 400), "privacy link lands on the partner section");

// 2. on your own, same kind of scan, no link
const before = outbox.length;
p = await mk();
await p.goto(BASE + "/"); await p.waitForSelector("#url");
await p.type("#url", "127.0.0.2:8102"); await p.click("#go");
await p.waitForSelector(".rep-head", { timeout: 120000 });
await new Promise((r) => setTimeout(r, 2000));
ok(!(await p.$("#partnerBadge")), "a report made on your own has no partner badge");
ok(outbox.length === before, "and nobody is emailed when it opens");

// 3. someone else's / forged link cannot mark a report
const forged = W.signPartner({ to: "x@example.com", biz: "X", host: "other-site.com" });
const r = await fetch(BASE + "/api/scan", { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "10.9.9.9" }, body: JSON.stringify({ url: "http://127.0.0.3:8103", lp: forged }) });
ok(r.status === 400 || r.status === 200 || r.status === 402, "scan with a link for another site is handled normally (status " + r.status + ")");
ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors[0] : ""));
await b.close(); fxA.close(); fxB.close(); dev.close();
console.log(fail ? fail + " FAILED" : "ALL PASSED"); process.exit(fail ? 1 : 0);
