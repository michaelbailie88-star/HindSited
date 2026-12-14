// Measures how a page looks, inside the rendered page (puppeteer page.evaluate), so this
// function must stay self-contained. It only MEASURES; public/rules.js turns the numbers into
// a score. Costs nothing: everything comes from the browser the scan already runs.
export function visualAudit(opts) {
  const W = (opts && opts.w) || 390, H = (opts && opts.h) || 844;
  const docH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
  const out = { w: W, h: H, docH };

  // ---- colour helpers
  const parse = (c) => {
    const m = String(c || "").match(/rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?/);
    if (!m) return null;
    let a = m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const hsl = (c) => {
    const r = c.r / 255, g = c.g / 255, b = c.b / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    const l = (mx + mn) / 2; if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360; return { h, s, l };
  };
  // background behind an element: nearest opaque colour up the tree, or null if an image sits behind it
  const bgBehind = (el) => {
    let layers = [];
    for (let p = el, i = 0; p && i < 30; p = p.parentElement, i++) {
      const cs = getComputedStyle(p);
      if (cs.backgroundImage && cs.backgroundImage !== "none") return null; // gradient or picture: can't know
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };

  const visible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  };

  // ---- text: contrast, sizes, families, line height
  const sizeW = {}, famW = {}, famAll = {};
  let textChars = 0, lowChars = 0, tinyChars = 0, measuredChars = 0, lhOk = 0, lhN = 0, bodyChars = 0, bodySizeSum = 0;
  const lowSamples = [];
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  let n, seen = 0;
  while ((n = walker.nextNode()) && seen < 4000) {
    const t = n.nodeValue.replace(/\s+/g, " ").trim();
    if (t.length < 2) continue;
    const el = n.parentElement;
    if (!el || el.closest("script,style,noscript,template,svg,code,pre,select,option") || !visible(el)) continue;
    seen++;
    const cs = getComputedStyle(el);
    const len = t.length, fs = Math.round(parseFloat(cs.fontSize) || 0);
    textChars += len;
    sizeW[fs] = (sizeW[fs] || 0) + len;
    const fam = (cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim().toLowerCase();
    famW[fam] = (famW[fam] || 0) + len;
    if (fs < 14) tinyChars += len;
    const fg = parse(cs.color), bg = bgBehind(el);
    if (fg && bg) {
      measuredChars += len;
      const c = ratio(fg.a < 1 ? over(fg, bg) : fg, bg);
      const big = fs >= 24 || (fs >= 18.66 && (+cs.fontWeight >= 700 || cs.fontWeight === "bold"));
      if (c < (big ? 3 : 4.5)) { lowChars += len; if (lowSamples.length < 4) lowSamples.push(t.slice(0, 40) + " (" + c.toFixed(1) + ":1)"); }
    }
    const lh = parseFloat(cs.lineHeight);
    if (len > 60 && fs) { const r = isNaN(lh) ? 1.2 : lh / fs; lhN++; if (r >= 1.3 && r <= 2) lhOk++; bodyChars += len; bodySizeSum += fs * len; }
  }
  out.textChars = textChars;
  out.lowContrastShare = measuredChars ? lowChars / measuredChars : 0;
  out.lowContrastSamples = lowSamples;
  out.tinyShare = textChars ? tinyChars / textChars : 0;
  out.bodySize = bodyChars ? Math.round(bodySizeSum / bodyChars) : null;
  out.lineHeightOkShare = lhN ? lhOk / lhN : null;
  out.fontSizes = Object.keys(sizeW).filter((k) => sizeW[k] / (textChars || 1) > 0.01).length;
  const fams = Object.entries(famW).filter(([, v]) => v / (textChars || 1) > 0.03).map(([k]) => k);
  out.families = fams.length;
  out.familyNames = fams.slice(0, 5);
  const GENERIC = /^(serif|sans-serif|system-ui|ui-sans-serif|-apple-system|blinkmacsystemfont|segoe ui|roboto|arial|helvetica|helvetica neue|verdana|tahoma|georgia|times new roman|times)$/;
  // looks unstyled: the whole page in the browser's default serif, or default blue underlined links
  const bodyFam = (document.body && getComputedStyle(document.body).fontFamily || "").split(",")[0].replace(/["']/g, "").trim().toLowerCase();
  out.defaultSerif = /^(times new roman|times|serif)$/.test(bodyFam);
  out.genericOnly = fams.length > 0 && fams.every((f) => GENERIC.test(f));
  let defLinks = 0, links = 0, defBtn = 0, btns = 0;
  for (const a of Array.from(document.querySelectorAll("a[href]")).slice(0, 80)) { if (!visible(a)) continue; links++; const cs = getComputedStyle(a); if (cs.color === "rgb(0, 0, 238)" && cs.textDecorationLine === "underline") defLinks++; }
  for (const b of Array.from(document.querySelectorAll("button,input[type=submit],input[type=button]")).slice(0, 40)) { if (!visible(b)) continue; btns++; const cs = getComputedStyle(b); if (cs.backgroundColor === "rgb(239, 239, 239)" && /outset|inset/.test(cs.borderStyle) || (cs.backgroundColor === "rgb(239, 239, 239)" && cs.borderTopWidth === "2px")) defBtn++; }
  out.defaultLinks = links ? defLinks / links : 0; out.defaultButtons = btns ? defBtn / btns : 0;

  // ---- hierarchy: biggest heading vs body, heading present in first screen
  let h1Size = 0, h1Top = null, headings = 0;
  for (const h of Array.from(document.querySelectorAll("h1,h2,h3")).slice(0, 60)) {
    if (!visible(h)) continue; headings++;
    if (h.tagName === "H1") { const cs = getComputedStyle(h); const fs = parseFloat(cs.fontSize) || 0; if (fs > h1Size) { h1Size = fs; h1Top = h.getBoundingClientRect().top + window.scrollY; } }
  }
  out.headings = headings; out.h1Size = Math.round(h1Size); out.h1Top = h1Top == null ? null : Math.round(h1Top);
  const maxSize = Math.max(0, ...Object.keys(sizeW).map(Number));
  out.sizeRatio = out.bodySize ? +(Math.max(maxSize, h1Size) / out.bodySize).toFixed(2) : null;

  // ---- colour: how many distinct strong colours the page leans on
  const hueArea = new Array(12).fill(0); let colourArea = 0, neutralArea = 0;
  const walk = Array.from(document.querySelectorAll("body *")).slice(0, 1500);
  for (const el of walk) {
    const cs = getComputedStyle(el);
    const c = parse(cs.backgroundColor); if (!c || c.a < 0.6) continue;
    const r = el.getBoundingClientRect(); if (r.width < 8 || r.height < 8) continue;
    const area = Math.min(r.width, W * 2) * Math.min(r.height, 1600);
    const v = hsl(c);
    if (v.s < 0.2 || v.l > 0.93 || v.l < 0.07) neutralArea += area; else { hueArea[Math.floor(v.h / 30) % 12] += area; colourArea += area; }
  }
  for (const a of Array.from(document.querySelectorAll("a,button,h1,h2,h3,[class*=btn],[class*=button]")).slice(0, 200)) {
    if (!visible(a)) continue; const c = parse(getComputedStyle(a).color); if (!c) continue; const v = hsl(c);
    if (v.s >= 0.35 && v.l > 0.15 && v.l < 0.85) { hueArea[Math.floor(v.h / 30) % 12] += 4000; colourArea += 4000; }
  }
  out.strongHues = colourArea ? hueArea.filter((x) => x / colourArea > 0.08).length : 0;
  out.colourShare = colourArea + neutralArea ? colourArea / (colourArea + neutralArea) : 0;

  // ---- imagery: how much of the page is pictures, how good they look
  let imgs = 0, blurry = 0, squashed = 0, firstScreenImgArea = 0, imgArea = 0, bgPics = 0;
  for (const im of Array.from(document.images).slice(0, 120)) {
    if (!visible(im)) continue;
    const r = im.getBoundingClientRect(); if (r.width < 40 || r.height < 40) continue;
    imgs++; const area = r.width * r.height; imgArea += area;
    const top = r.top + window.scrollY;
    if (top < H) firstScreenImgArea += Math.max(0, Math.min(r.bottom + window.scrollY, H) - top) * Math.min(r.width, W);
    if (im.complete && im.naturalWidth) {
      if (im.naturalWidth < r.width * 0.65 && im.naturalWidth < 800) blurry++;
      const fit = getComputedStyle(im).objectFit;
      if (fit !== "cover" && fit !== "contain" && fit !== "scale-down" && fit !== "none") {
        const a = (r.width / r.height) / (im.naturalWidth / im.naturalHeight);
        if (Math.abs(a - 1) > 0.18) squashed++;
      }
    }
  }
  for (const el of walk) {
    const cs = getComputedStyle(el);
    if (cs.backgroundImage && /url\(/.test(cs.backgroundImage)) {
      const r = el.getBoundingClientRect(); if (r.width < 120 || r.height < 80 || !visible(el)) continue;
      bgPics++; const top = r.top + window.scrollY;
      if (top < H) firstScreenImgArea += Math.max(0, Math.min(r.bottom + window.scrollY, H) - top) * Math.min(r.width, W);
    }
  }
  const vids = Array.from(document.querySelectorAll("video,iframe[src*=youtube],iframe[src*=vimeo]")).filter(visible).length;
  out.images = imgs; out.bgPictures = bgPics; out.videos = vids; out.blurryImages = blurry; out.squashedImages = squashed;
  out.firstScreenPicShare = Math.min(1, firstScreenImgArea / (W * H));
  out.picturesPerScreen = docH ? +(((imgs + bgPics + vids) / (docH / H))).toFixed(2) : 0;

  // ---- layout: cramped edges, walls of text, spacing between sections, overflow
  let cramped = 0, edgeN = 0;
  for (const el of Array.from(document.querySelectorAll("p,li,h1,h2,h3,h4,a,span,div")).slice(0, 700)) {
    if (!el.firstChild || el.firstChild.nodeType !== 3 || !el.firstChild.nodeValue.trim() || !visible(el)) continue;
    const r = el.getBoundingClientRect(); if (r.width < 30) continue;
    edgeN++; if (r.left < 6 || r.right > W - 4 && r.right <= W + 40) { if (r.left < 6 || W - r.right < 6) cramped++; }
  }
  out.edgeTouchShare = edgeN ? cramped / edgeN : 0;
  let wall = 0;
  for (const p of Array.from(document.querySelectorAll("p,div")).slice(0, 500)) {
    if (!visible(p)) continue; const t = (p.innerText || ""); if (p.children.length > 3) continue;
    const words = t.trim().split(/\s+/).length; if (words > wall) wall = words;
  }
  out.longestTextBlock = wall;
  let tight = 0, secs = 0;
  const kids = Array.from(document.querySelectorAll("main > *, body > section, body > div > section, section")).filter(visible).slice(0, 40);
  for (const s of kids) { const cs = getComputedStyle(s), r = s.getBoundingClientRect(); if (r.height < 60) continue; secs++; if (parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) < 16 && parseFloat(cs.marginTop) + parseFloat(cs.marginBottom) < 8) tight++; }
  out.tightSectionShare = secs >= 3 ? tight / secs : 0; out.sections = secs;
  out.hScroll = document.documentElement.scrollWidth > W + 8;
  // first screen: words and interactive things competing for attention
  let foldWords = 0, foldTargets = 0;
  for (const el of Array.from(document.querySelectorAll("a[href],button,input,select,textarea")).slice(0, 300)) { if (!visible(el)) continue; const r = el.getBoundingClientRect(); if (r.top + window.scrollY < H && r.bottom > 0) foldTargets++; }
  for (const el of Array.from(document.querySelectorAll("p,h1,h2,h3,li")).slice(0, 300)) { if (!visible(el)) continue; const r = el.getBoundingClientRect(); if (r.top + window.scrollY < H && r.bottom > 0) foldWords += (el.innerText || "").trim().split(/\s+/).length; }
  out.foldWords = foldWords; out.foldTargets = foldTargets;
  return out;
}
