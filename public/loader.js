// Homepage loader: once per visit, homepage only, skipped for reduced motion. Tap or Escape to skip.
// The sample page is built here so its made-up phone number and price never sit in the site's HTML.
(() => {
try {
  if (location.pathname !== "/" || location.hash) return;
  if (/[?&](checkout|already|deleted|scan|k|lp|mode|next|plan|plans|t)=/.test(location.search)) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || sessionStorage.getItem("hsLoader")) return;
  sessionStorage.setItem("hsLoader", "1");
} catch { return; }
document.body.insertAdjacentHTML("afterbegin", `<div id="hsp" aria-hidden="true"> <div id="hsp-chart">  <div class="hsp-card"><div class="hsp-r hsp-r1">H</div><div class="hsp-r hsp-r2">IN</div><div class="hsp-r hsp-r3"><span>DSI<svg viewBox="0 0 200 80" preserveAspectRatio="none"><path id="hsp-oval" pathLength="100" d="M22 14C70 2 150 2 182 16C204 30 198 62 172 70C130 80 60 80 24 68C0 58 0 26 34 10"/></svg></span></div><div class="hsp-r hsp-r4">TED</div><div class="hsp-r hsp-r5">20/20</div></div>  <p class="hsp-ask">Look closer&hellip;</p> </div> <div id="hsp-scan">  <div class="hsp-count"><b id="hsp-n">0</b> <span>things hiding</span></div>  <div class="hsp-phone">   <div class="hsp-bar"><i></i><i></i><i></i><span>yourbusiness.com &middot; sample</span></div>   <div class="hsp-site">    <div class="hsp-top"><strong>Your Business</strong><span class="hsp-hit" data-f="Fake phone number">123-456-7890</span></div>    <div class="hsp-pic"><svg viewBox="0 0 300 90" preserveAspectRatio="xMidYMid slice"><rect width="300" height="90" fill="#cfe0ee"/><circle cx="238" cy="28" r="14" fill="#f7d774"/><path d="M0 90L80 36L140 90ZM90 90L180 46L300 90Z" fill="#7fa187"/></svg></div>    <div class="hsp-h">Welcome to our website</div>    <div class="hsp-ln"></div><div class="hsp-ln hsp-s"></div>    <div class="hsp-btnrow"><span class="hsp-hit hsp-btn" data-f="Button does nothing">Book now</span></div>    <div class="hsp-price"><span>Service call</span><span class="hsp-hit" data-f="$0 price">$0.00</span></div>    <div class="hsp-foot"><span class="hsp-hit" data-f="Stuck in 2019">&copy; 2019 All rights reserved</span></div>   </div>   <div id="hsp-lens"></div>  </div> </div> <div id="hsp-end">  <div class="hsp-eye"><i></i></div>  <div class="hsp-wm">Hind<span>Sited</span></div>  <div class="hsp-line">See what your website's been <em>hiding</em>.</div> </div> <div id="hsp-track"><i id="hsp-bar"></i></div></div>`);
const root = document.getElementById("hsp");
const $=s=>document.querySelector(s),cl=(v)=>Math.max(0,Math.min(1,v)),ez=t=>1-Math.pow(1-t,3),io=t=>t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
const rows=[...document.querySelectorAll('#hsp .hsp-r')],hits=[...document.querySelectorAll('#hsp .hsp-hit')],scan=$('#hsp-scan'),chart=$('#hsp-chart'),end=$('#hsp-end'),lens=$('#hsp-lens'),phone=$('#hsp .hsp-phone');
function render(t){
 rows.forEach((r,i)=>{const k=ez(cl((t-.1-i*.11)/.35));r.style.filter=`blur(${(1-k)*16}px)`;r.style.opacity=.35+.65*k});
 $('#hsp-oval').style.strokeDashoffset=100*(1-io(cl((t-.75)/.4)));
 const out=ez(cl((t-1.25)/.25));chart.style.opacity=1-out;chart.style.transform=`scale(${1+out*.5})`;chart.style.visibility=out<1?'visible':'hidden';
 const ein=ez(cl((t-2.95)/.3)),sin=ez(cl((t-1.3)/.3));scan.style.opacity=sin*(1-ein);scan.style.transform=`translateY(${(1-sin)*50-ein*40}px)`;scan.style.visibility=t>1.3&&ein<1?'visible':'hidden';
 const p=io(cl((t-1.5)/1.15)),h=phone.clientHeight,ly=h*(.06+.9*p);
 lens.style.top=ly+'px';lens.style.left=(50+Math.sin(p*Math.PI*3)*22)+'%';lens.style.opacity=cl((t-1.45)/.15)*(1-cl((t-2.68)/.15));
 let n=0;hits.forEach(e=>{const y=e.getBoundingClientRect().top+e.offsetHeight/2-phone.getBoundingClientRect().top;const on=t>1.5&&(ly>=y-4||t>2.65);e.classList.toggle('hsp-on',on);if(on)n++});
 $('#hsp-n').textContent=n;
 end.style.opacity=ein;end.style.visibility=ein>0?'visible':'hidden';end.style.transform=`scale(${.9+.1*ein})`;
 $('#hsp-bar').style.transform=`scaleX(${cl(t/3.5)})`;
}

let done = false, t0 = null;
const finish = () => {
  if (done) return;
  done = true;
  removeEventListener("keydown", onKey);
  root.style.opacity = 0;
  root.style.pointerEvents = "none";
  setTimeout(() => root.remove(), 400);
};
const onKey = (e) => { if (e.key === "Escape") finish(); };
addEventListener("keydown", onKey);
root.addEventListener("click", finish);
setTimeout(finish, 4500);
render(0);
requestAnimationFrame(function loop(x) {
  if (done) return;
  t0 ??= x;
  const t = (x - t0) / 1000;
  render(t);
  if (t >= 3.6) finish(); else requestAnimationFrame(loop);
});
})();
