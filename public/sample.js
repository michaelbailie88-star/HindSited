// Scroll-through sample report on the homepage: a lens moves down a made-up page, circles each problem
// and the score counts up. The sample's wording is drawn by CSS (data-t), so HindSited's own scan of
// this page never reads the made-up phone number or price as real content.
(() => {
  const hero = document.getElementById("hero");
  if (!hero) return;
  const found = [
    ["Fake phone number", "Customers who tap it reach nobody."],
    ["Button does nothing", "They try to book, then give up."],
    ["Price shows as $0", "It looks broken, so trust drops."],
    ["Expired sale still up", "It tells people nobody is looking after the site."],
    ["Footer stuck in 2019", "They wonder if you're still open."],
  ];
  const t = (tag, cls, text) => `<${tag} class="${cls}" data-t="${text}"></${tag}>`;
  const hit = (inner) => `<div class="smp-hit">${inner}<svg viewBox="0 0 200 80" preserveAspectRatio="none" aria-hidden="true"><path d="M22 14C70 2 150 2 182 16C204 30 198 62 172 70C130 80 60 80 24 68C0 58 0 26 34 10"/></svg></div>`;
  hero.insertAdjacentHTML("afterend", `<section class="smp" id="smp" aria-label="Sample report">
  <div class="smp-stage"><div class="wrap smp-in">
    <div class="smp-copy">
      <p class="eyebrow">Sample report</p>
      <h2 class="sec-h">Watch it find what's hiding</h2>
      <div class="smp-score"><b id="smpScore">0</b><span>/ 100<br><em id="smpCount">0 problems found</em></span></div>
      <p class="smp-note" id="smpNote" aria-live="off">Scroll to run the lens down the page.</p>
      <p class="smp-fine">A made-up business, shown as an example.</p>
    </div>
    <div class="smp-page" aria-hidden="true">
      <div class="smp-bar"><i></i><i></i><i></i>${t("span", "", "yourbusiness.com")}</div>
      <div class="smp-body">
        <div class="smp-row">${t("strong", "smp-name", "Your Business")}${hit(t("span", "smp-tel", "123-456-7890"))}</div>
        ${t("div", "smp-h", "We do quality work")}
        ${hit(t("span", "smp-btn", "Book now"))}
        <div class="smp-row">${t("span", "", "Basic service")}${hit(t("span", "smp-price", "$0.00"))}</div>
        ${hit(t("span", "smp-sale", "Summer sale ends Aug 31!"))}
        <div class="smp-foot">${hit(t("span", "", "© 2019 Your Business"))}</div>
      </div>
      <div class="smp-lens"></div>
    </div>
  </div></div></section>`);

  const sec = document.getElementById("smp");
  const hits = [...sec.querySelectorAll(".smp-hit")];
  const page = sec.querySelector(".smp-page"), lens = sec.querySelector(".smp-lens");
  const score = document.getElementById("smpScore"), count = document.getElementById("smpCount"), note = document.getElementById("smpNote");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) sec.classList.add("smp-still");
  const FINAL = 48;
  let shown = -1, queued = false;

  function paint() {
    queued = false;
    if (hero.hidden) return;
    const r = sec.getBoundingClientRect(), span = r.height - innerHeight;
    const p = still ? 1 : Math.max(0, Math.min(1, -r.top / (span || 1)));
    let n = 0;
    hits.forEach((h, i) => { const on = p >= 0.08 + i * 0.18; h.classList.toggle("on", on); if (on) n++; });
    score.textContent = Math.round(FINAL * Math.min(1, p / 0.82));
    const pr = page.getBoundingClientRect();
    const target = hits[Math.min(hits.length - 1, n)].getBoundingClientRect();
    const rest = n === 0 && p === 0;
    lens.style.transform = `translate(${target.left - pr.left + target.width / 2}px, ${target.top - pr.top + target.height / 2}px)`;
    lens.style.opacity = still || rest || p > 0.92 ? 0 : 1;
    if (n !== shown) {
      shown = n;
      count.textContent = `${n} problem${n === 1 ? "" : "s"} found`;
      note.innerHTML = n ? `<strong>${found[n - 1][0]}.</strong> ${found[n - 1][1]}` : "Scroll to run the lens down the page.";
    }
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue, { passive: true });
  new MutationObserver(queue).observe(hero, { attributes: true, attributeFilter: ["hidden"] });
  paint();
})();
