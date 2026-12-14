// The looks rater against two local sites with the same clean technicals: one polished, one ugly.
// Usage: HS_ALLOW_LOCAL=1 HS_LOCAL_CHROME=/path/to/chrome node test/visual.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../netlify/lib/browser.mjs";
import { serve, scanLocal } from "./run.mjs";
process.env.HS_ALLOW_LOCAL = "1";
const here = path.dirname(fileURLToPath(import.meta.url));
const servers = [await serve(path.join(here, "fixtures", "nice"), 8111), await serve(path.join(here, "fixtures", "ugly"), 8112)];
const browser = await launchBrowser();
let fail = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fail++; };
const nice = (await scanLocal(browser, "http://127.0.0.1:8111/")).report;
const ugly = (await scanLocal(browser, "http://127.0.0.1:8112/")).report;
for (const [n, r] of [["nice", nice], ["ugly", ugly]]) {
  console.log(`${n}: final ${r.score}, checks ${r.checksScore}, looks ${r.visual && r.visual.score} (${r.visual && r.visual.label})`,
    r.visual && Object.entries(r.visual.parts).map(([k, p]) => k + ":" + p.score).join(" "));
  if (r.visual) for (const i of r.visual.issues) console.log("   -" + i.pts + " " + i.title + (i.evidence ? " [" + i.evidence + "]" : ""));
}
ok(!!nice.visual && !!ugly.visual, "both sites get a looks score");
ok(nice.visual.score >= 80, "polished site looks score is high (" + nice.visual.score + ")");
ok(ugly.visual.score <= 45, "ugly site looks score is low (" + ugly.visual.score + ")");
const techOnly = (r) => r.findings.filter((f) => !["no_https", "no_sitemap"].includes(f.rule)).length;
ok(techOnly(ugly) <= 2 && ugly.checksScore >= 80, "ugly site passes the technical checks (checks " + ugly.checksScore + ")");
ok(ugly.score <= 79, "ugly site cannot score above 79 overall (final " + ugly.score + ")");
ok(nice.score > ugly.score + 20, "polished site finishes well ahead (" + nice.score + " vs " + ugly.score + ")");
await browser.close(); servers.forEach((s) => s.close());
console.log(fail ? "FAILED" : "ALL PASSED"); process.exit(fail ? 1 : 0);
