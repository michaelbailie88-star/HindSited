// Unit tests for the LazyLeads mini-audit (no network, no browser).
// Run: node --test test/mini-audit.test.mjs   (or npm run test:unit)
import test from "node:test";
import assert from "node:assert/strict";
import {
  auditHtml, txtValue, parseDoh, mxHosts, mailProvider, emailAuth, emailFindings, speedFinding, emailHook, rankIssues,
  summarize, cacheKey, cacheFresh, ownsDomain, platformOf, MINI_RULES, ruleInfo, CACHE_MS, FAIL_CACHE_MS,
} from "../netlify/lib/miniaudit.mjs";
import { runMiniAudit, allowed } from "../netlify/functions/mini-audit.mjs";

const NOW = Date.UTC(2026, 11, 2, 13, 0, 0); // 2 Dec 2026
const page = (body, head = "<title>Joe's Plumbing | Guelph plumber</title><meta name=\"description\" content=\"Licensed plumbers in Guelph.\">") =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const GOOD_BODY = `<header><a href="tel:+15198224410">Call now</a><a href="/quote">Get a quote</a></header>
  <main><h1>Joe's Plumbing</h1><p>Family-run plumbing in Guelph since 1998. We fix leaks, install water heaters and handle emergencies day or night.</p>
  <section><h2>What our customers say</h2><p>★★★★★ "Fast and tidy." - Sam</p></section>
  <p>Call us at <a href="tel:+15198224410">(519) 822-4410</a></p></main><footer>© 2026 Joe's Plumbing</footer>`;
const rules = (r) => r.findings.map((f) => f.rule).sort();
const audit = (html, url = "https://joesplumbing.ca/") => auditHtml(html, { finalUrl: url, now: NOW });

test("a clean homepage has no findings", () => {
  const r = audit(page(GOOD_BODY));
  assert.deepEqual(rules(r), []);
  assert.equal(r.facts.topCta, true);
  assert.equal(r.facts.reviews, true);
  assert.equal(r.facts.copyrightYear, 2026);
});

test("fake 123-456-7890 phone number is flagged as placeholder contact, not as untappable", () => {
  const r = audit(page(GOOD_BODY.replace("(519) 822-4410", "123-456-7890").replace(/<a href="tel:\+15198224410">\(519\)/, "<span>(519)")));
  assert.ok(rules(r).includes("placeholder_contact"));
  const f = r.findings.find((x) => x.rule === "placeholder_contact");
  assert.match(f.evidence, /123-456-7890/);
  assert.ok(!rules(r).includes("no_tap_to_call"));
});

test("example.com email is a placeholder contact", () => {
  const r = audit(page(GOOD_BODY + "<p>Email name@example.com</p>"));
  assert.ok(rules(r).includes("placeholder_contact"));
});

test("$0 price inside a price element is flagged; $0 down payment is not", () => {
  const r = audit(page(GOOD_BODY + `<div class="product"><h3>Drain cleaning</h3><span class="price">$0.00</span></div>`));
  assert.ok(rules(r).includes("zero_price"));
  assert.match(r.findings.find((f) => f.rule === "zero_price").evidence, /\$0\.00/);
  const ok = audit(page(GOOD_BODY + `<p>Financing price: $0 down payment on water heaters</p>`));
  assert.ok(!rules(ok).includes("zero_price"));
});

test("a 2019 footer is out of date; last year's footer is not (more than a year behind only)", () => {
  const r = audit(page(GOOD_BODY.replace("© 2026", "© 2019")));
  const f = r.findings.find((x) => x.rule === "old_copyright");
  assert.ok(f);
  assert.equal(f.extra.year, 2019);
  assert.ok(!rules(audit(page(GOOD_BODY.replace("© 2026", "© 2025")))).includes("old_copyright"));
  // a range uses the latest year
  assert.ok(!rules(audit(page(GOOD_BODY.replace("© 2026", "© 2015 - 2026")))).includes("old_copyright"));
});

test("copyright split across elements is still read", () => {
  const r = audit(page(GOOD_BODY.replace("<footer>© 2026 Joe's Plumbing</footer>", "<footer><span>©</span><span>2018</span></footer>")));
  assert.ok(rules(r).includes("old_copyright"));
});

test("noindex in a meta tag or the X-Robots-Tag header is flagged", () => {
  const head = "<title>Joe's</title><meta name=\"description\" content=\"x\"><meta name=\"robots\" content=\"noindex, nofollow\">";
  assert.ok(rules(audit(page(GOOD_BODY, head))).includes("noindex"));
  const viaHeader = auditHtml(page(GOOD_BODY), { finalUrl: "https://joesplumbing.ca/", robotsHeader: "noindex", now: NOW });
  assert.ok(rules(viaHeader).includes("noindex"));
  assert.ok(!rules(audit(page(GOOD_BODY, "<title>a</title><meta name=\"description\" content=\"x\"><meta name=\"robots\" content=\"index, follow\">"))).includes("noindex"));
});

test("missing title and meta description, and plain http", () => {
  const r = auditHtml(page(GOOD_BODY, ""), { finalUrl: "http://joesplumbing.ca/", now: NOW });
  assert.deepEqual(rules(r), ["no_https", "no_meta_desc", "no_title"]);
});

test("lorem ipsum and template wording are flagged", () => {
  assert.ok(rules(audit(page(GOOD_BODY + "<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>"))).includes("lorem"));
  assert.ok(rules(audit(page(GOOD_BODY + "<p>This is a paragraph. Click here to add your own text.</p>"))).includes("template_text"));
});

test("phone shown without a tel: link is untappable", () => {
  const body = GOOD_BODY.replace(/<a href="tel:\+15198224410">\(519\) 822-4410<\/a>/, "(519) 822-4410").replace('<a href="tel:+15198224410">Call now</a>', "");
  const r = audit(page(body));
  assert.ok(rules(r).includes("no_tap_to_call"));
  assert.match(r.findings.find((f) => f.rule === "no_tap_to_call").evidence, /822-4410/);
});

test("no call-to-action near the top, and no reviews", () => {
  const filler = "<p>" + "We do great plumbing work for homes and businesses across the region. ".repeat(12) + "</p>";
  const body = `<main><h1>Joe's</h1>${filler}<a href="/contact">Contact us</a></main><footer>© 2026</footer>`;
  const r = audit(page(body));
  assert.ok(rules(r).includes("no_cta_fold"));
  assert.ok(rules(r).includes("no_reviews_home"));
});

test("reviews from a widget script or JSON-LD rating count as reviews", () => {
  const filler = "<p>" + "Plumbing done right in Guelph and area. ".repeat(10) + "</p>";
  const base = `<a href="tel:+15198224410">Call</a><h1>Joe's</h1>${filler}<footer>© 2026</footer>`;
  assert.ok(!rules(audit(page(base + '<script src="https://static.elfsight.com/platform/platform.js"></script>'))).includes("no_reviews_home"));
  assert.ok(!rules(audit(page(base + '<script type="application/ld+json">{"@type":"LocalBusiness","aggregateRating":{"ratingValue":"4.9"}}</script>'))).includes("no_reviews_home"));
});

test("hidden placeholder text is ignored", () => {
  const r = audit(page(GOOD_BODY + '<div style="display:none">123-456-7890 lorem ipsum dolor sit amet</div><p class="sr-only">$0.00 price</p>'));
  assert.deepEqual(rules(r), []);
});

test("a page built by JavaScript doesn't get 'missing' findings it can't prove", () => {
  const r = audit(page('<div id="root"></div><script src="/app.js"></script>'));
  assert.equal(r.facts.thinHtml, true);
  for (const rule of ["no_cta_fold", "no_reviews_home", "no_tap_to_call"]) assert.ok(!rules(r).includes(rule), rule);
});

test("platform detection", () => {
  assert.equal(platformOf('<script src="https://cdn.shopify.com/s/x.js"></script>'), "shopify");
  assert.equal(platformOf('<body class="woocommerce-page">'), "woocommerce");
  assert.equal(platformOf('<link href="/wp-content/themes/x.css">'), "wordpress");
  assert.equal(platformOf("<p>hi</p>"), null);
});

// ---------------------------------------------------------------- DNS
const doh = (Status, answers) => ({ Status, Answer: answers });
test("TXT answers in quoted pieces are joined", () => {
  assert.equal(txtValue('"v=spf1 include:_spf.google.com" " ~all"'), "v=spf1 include:_spf.google.com ~all");
  assert.equal(txtValue('"v=DMARC1; p=reject; rua=mailto:a@b.com"'), "v=DMARC1; p=reject; rua=mailto:a@b.com");
  assert.equal(txtValue('"say \\"hi\\""'), 'say "hi"');
});

test("parseDoh keeps only the asked-for type and treats NXDOMAIN as an answered 'none'", () => {
  const r = parseDoh(doh(0, [{ type: 5, data: "x.example." }, { type: 16, data: '"v=DMARC1; p=none"' }]), "TXT");
  assert.deepEqual(r, { ok: true, nx: false, values: ["v=DMARC1; p=none"] });
  assert.deepEqual(parseDoh(doh(3, undefined), "TXT"), { ok: true, nx: true, values: [] });
  assert.equal(parseDoh(doh(2, []), "TXT").ok, false); // SERVFAIL = unknown
  assert.equal(parseDoh(null, "MX").ok, false);
});

test("MX hosts sort by priority and name the provider", () => {
  const hosts = mxHosts(["10 alt1.aspmx.l.google.com.", "1 aspmx.l.google.com."]);
  assert.deepEqual(hosts, ["aspmx.l.google.com", "alt1.aspmx.l.google.com"]);
  assert.equal(mailProvider(hosts), "google");
  assert.equal(mailProvider(["joes-ca.mail.protection.outlook.com"]), "microsoft");
  assert.equal(mailProvider([]), null);
});

test("email auth: Google Workspace with SPF but no DMARC", () => {
  const a = emailAuth({
    domain: "joesplumbing.ca",
    mx: parseDoh(doh(0, [{ type: 15, data: "1 aspmx.l.google.com." }]), "MX"),
    txt: parseDoh(doh(0, [{ type: 16, data: '"google-site-verification=abc"' }, { type: 16, data: '"v=spf1 include:_spf.google.com ~all"' }]), "TXT"),
    dmarc: parseDoh(doh(3), "TXT"),
  });
  assert.equal(a.checked, true);
  assert.equal(a.provider, "google");
  assert.equal(a.hasSpf, true);
  assert.equal(a.hasDmarc, false);
  assert.deepEqual(emailFindings(a).map((f) => f.rule), ["no_dmarc"]);
});

test("email auth: DMARC policy is read", () => {
  const a = emailAuth({ domain: "x.com", mx: { ok: true, values: ["10 mx.x.com."] }, txt: { ok: true, values: [] }, dmarc: { ok: true, values: ["v=DMARC1; p=quarantine; pct=100"] } });
  assert.equal(a.hasDmarc, true);
  assert.equal(a.dmarcPolicy, "quarantine");
  assert.deepEqual(emailFindings(a).map((f) => f.rule), ["no_spf"]);
});

test("email auth never claims a gap when a lookup failed or the domain gets no email", () => {
  const failed = emailAuth({ domain: "x.com", mx: { ok: true, values: ["10 mx.x.com."] }, txt: null, dmarc: null });
  assert.equal(failed.hasDmarc, null);
  assert.equal(failed.hasSpf, null);
  assert.deepEqual(emailFindings(failed), []);
  const noMail = emailAuth({ domain: "x.com", mx: { ok: true, values: [] }, txt: { ok: true, values: [] }, dmarc: { ok: true, values: [] } });
  assert.equal(noMail.receivesEmail, false);
  assert.deepEqual(emailFindings(noMail), []);
});

test("only domains the business owns get email lookups", () => {
  assert.equal(ownsDomain("joesplumbing.ca"), true);
  assert.equal(ownsDomain("joes.co.uk"), true);
  assert.equal(ownsDomain("joes.wixsite.com"), false);
  assert.equal(ownsDomain("joes.netlify.app"), false);
  assert.equal(ownsDomain("10.0.0.1"), false);
});

// ---------------------------------------------------------------- hooks and ranking
test("every rule the mini-audit can report has a title, weight and a non-empty hook", () => {
  for (const rule of MINI_RULES) {
    const info = ruleInfo(rule);
    assert.ok(info && info.title && Number.isFinite(info.weight), rule);
    const hook = emailHook({ rule, evidence: "123-456-7890", extra: { year: 2019, score: 31, domain: "joes.ca", status: 500 } }, { host: "joes.ca" });
    assert.ok(hook.length > 20 && !/undefined|null|NaN/.test(hook), rule + ": " + hook);
  }
});

test("hooks quote the real evidence in plain English", () => {
  assert.equal(emailHook({ rule: "placeholder_contact", evidence: "123-456-7890" }),
    "Your homepage shows '123-456-7890' as contact info, which looks like template placeholder text, so anyone who tries it can't reach you.");
  assert.equal(emailHook({ rule: "old_copyright", evidence: "© 2019", extra: { year: 2019 } }, { host: "joes.ca" }),
    "The footer on joes.ca still says © 2019, which can make visitors wonder if the business is still active.");
  assert.equal(emailHook({ rule: "slow_mobile", evidence: "", extra: { score: 31 } }),
    "Google's own speed test gives your homepage 31/100 on phones, and slow pages lose visitors before they load.");
  assert.match(emailHook({ rule: "no_dmarc", extra: { domain: "joes.ca" } }), /^Your email domain \(joes\.ca\) has no DMARC record/);
  // evidence can't break out of its quotes
  assert.ok(!emailHook({ rule: "template_text", evidence: 'He said "hi"' }).includes('"hi"'));
});

test("speed thresholds match the full HindSited report", () => {
  assert.equal(speedFinding(31).weight, 8);
  assert.equal(speedFinding(60).weight, 5);
  assert.equal(speedFinding(80), null);
  assert.equal(speedFinding(null), null);
});

test("issues rank by weight, then by the mini-audit order, and stop at 5", () => {
  const ranked = rankIssues([
    { rule: "old_copyright", evidence: "© 2019", extra: { year: 2019 } },
    { rule: "no_meta_desc" },
    { rule: "placeholder_contact", evidence: "123-456-7890" },
    { rule: "no_https", evidence: "http://x" },
    { rule: "noindex" },
    { rule: "no_title" },
    { rule: "unknown_rule" },
  ], { host: "joes.ca" });
  assert.deepEqual(ranked.map((i) => i.rule), ["no_https", "noindex", "placeholder_contact", "no_title", "no_meta_desc"]);
  assert.deepEqual(Object.keys(ranked[0]).sort(), ["category", "emailHook", "evidence", "plainEnglish", "rule", "severity", "weight"]);
  assert.equal(ranked[0].severity, "high");
  assert.equal(ranked[0].category, "trust");
});

test("summarize builds the response LazyLeads reads", () => {
  const entry = {
    url: "https://joes.ca/", finalUrl: "https://www.joes.ca/", at: new Date(NOW).toISOString(), reachable: true,
    findings: [{ rule: "old_copyright", evidence: "© 2019", extra: { year: 2019 } }],
    facts: { platform: "wordpress", thinHtml: false },
    emailAuth: { domain: "joes.ca", receivesEmail: true, hasDmarc: false, hasSpf: true, provider: "google" },
    speed: { state: "done", score: 42 },
  };
  const s = summarize(entry, { fullScanBase: "https://hindsited.com/" });
  assert.equal(s.mobileSpeedScore, 42);
  assert.equal(s.hasDmarc, false);
  assert.equal(s.speedPending, false);
  assert.equal(s.fullScanUrl, "https://hindsited.com/?scan=https%3A%2F%2Fjoes.ca%2F");
  assert.deepEqual(s.topIssues.map((i) => i.rule), ["slow_mobile", "old_copyright", "no_dmarc"]);
  const pending = summarize({ ...entry, speed: { state: "pending" } });
  assert.equal(pending.mobileSpeedScore, null);
  assert.equal(pending.speedPending, true);
});

test("cache: same site in any spelling, 24 h for good checks, 1 h for failed ones", () => {
  assert.equal(cacheKey("https://www.Joes.ca/"), cacheKey("https://joes.ca"));
  assert.equal(cacheKey("https://joes.ca/#top"), cacheKey("https://joes.ca/"));
  assert.notEqual(cacheKey("http://joes.ca/"), cacheKey("https://joes.ca/"));
  assert.match(cacheKey("https://joes.ca/"), /^m\/[a-f0-9]{40}$/);
  const at = new Date(NOW).toISOString();
  assert.equal(cacheFresh({ at, reachable: true }, NOW + CACHE_MS - 1), true);
  assert.equal(cacheFresh({ at, reachable: true }, NOW + CACHE_MS), false);
  assert.equal(cacheFresh({ at, reachable: false }, NOW + FAIL_CACHE_MS + 1), false);
  assert.equal(cacheFresh(null), false);
});

// ---------------------------------------------------------------- the function, with fake network
const fakePage = (body, { status = 200, url = "https://joes.ca/", headers = {} } = {}) => async () => ({ status, url, body, headers: new Headers({ "content-type": "text/html", ...headers }) });
const fakeDns = (map) => async (name, type) => map[type + " " + name] || { ok: true, nx: true, values: [] };

test("runMiniAudit: page findings plus DNS, speed left pending", async () => {
  const e = await runMiniAudit("https://joes.ca/", {
    fetchPage: fakePage(page(GOOD_BODY.replace("© 2026", "© 2019"))),
    lookup: fakeDns({ "MX joes.ca": { ok: true, nx: false, values: ["1 aspmx.l.google.com."] } }),
    now: NOW,
  });
  assert.equal(e.reachable, true);
  assert.deepEqual(e.findings.map((f) => f.rule), ["old_copyright"]);
  assert.equal(e.emailAuth.hasDmarc, false);
  assert.equal(e.speed.state, "pending");
  assert.deepEqual(summarize(e).topIssues.map((i) => i.rule), ["old_copyright", "no_dmarc", "no_spf"]);
});

test("runMiniAudit: a site that doesn't load or errors is reported, with no speed test", async () => {
  const down = await runMiniAudit("https://joes.ca/", { fetchPage: async () => { throw new Error("timeout"); }, lookup: fakeDns({}), now: NOW });
  assert.equal(down.reachable, false);
  assert.equal(down.speed.state, "skipped");
  assert.equal(summarize(down).topIssues[0].rule, "site_down");
  const err = await runMiniAudit("https://joes.ca/", { fetchPage: fakePage("<h1>Not found</h1>", { status: 404 }), lookup: fakeDns({}), now: NOW });
  assert.equal(summarize(err).topIssues[0].rule, "http_error");
  assert.match(summarize(err).topIssues[0].emailHook, /\(404\)/);
});

test("runMiniAudit: builder subdomains skip email lookups", async () => {
  let asked = 0;
  const e = await runMiniAudit("https://joes.wixsite.com/home", { fetchPage: fakePage(page(GOOD_BODY), { url: "https://joes.wixsite.com/home" }), lookup: async () => { asked++; return null; }, now: NOW });
  assert.equal(asked, 0);
  assert.equal(e.emailAuth, null);
});

test("shared secret: missing, short, wrong and right", () => {
  const req = (v) => new Request("https://hindsited.com/api/mini-audit", { method: "POST", headers: v ? { "x-lazyleads-secret": v } : {} });
  const keep = process.env.LAZYLEADS_SHARED_SECRET;
  try {
    delete process.env.LAZYLEADS_SHARED_SECRET;
    assert.equal(allowed(req("anything")), false);
    process.env.LAZYLEADS_SHARED_SECRET = "short";
    assert.equal(allowed(req("short")), false);
    process.env.LAZYLEADS_SHARED_SECRET = "s3cret-s3cret-s3cret-s3cret";
    assert.equal(allowed(req("s3cret-s3cret-s3cret-s3cre")), false);
    assert.equal(allowed(req()), false);
    assert.equal(allowed(req("s3cret-s3cret-s3cret-s3cret")), true);
  } finally { if (keep == null) delete process.env.LAZYLEADS_SHARED_SECRET; else process.env.LAZYLEADS_SHARED_SECRET = keep; }
});
