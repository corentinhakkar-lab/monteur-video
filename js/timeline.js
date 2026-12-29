// Timeline : blocs gardés en clair, passages coupés hachurés, sous-titres et textes en dessous.
import { clamp } from './core.js';
const RUL = 18, BLK = 62, CAP = 20, ITM = 20, THUMB = 34;
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export class Timeline {
  constructor(root, core, media, cb) {
    this.core = core; this.media = media; this.cb = cb; this.pps = 0; this.sel = -1; this.t = 0;
    root.innerHTML = '<div class="tl-in"><canvas></canvas><div class="tl-h" data-e="a" role="slider" aria-label="Début du bloc" tabindex="-1"></div><div class="tl-h" data-e="b" role="slider" aria-label="Fin du bloc" tabindex="-1"></div><div class="tl-p"></div></div>';
    this.root = root; this.inn = root.firstChild; [this.cv, this.ha, this.hb, this.ph] = this.inn.children; this.g = this.cv.getContext('2d');
    root.addEventListener('scroll', () => this.draw(), { passive: true }); this.ro = new ResizeObserver(() => { this.fit(); this.draw(); }); this.ro.observe(root);
    let d = null; const X = e => (e.clientX - this.inn.getBoundingClientRect().left) / this.pps;
    this.cv.addEventListener('pointerdown', e => { const y = e.offsetY; d = { x: e.clientX, y: e.clientY, rul: y < RUL + 4 }; if (d.rul) { this.cv.setPointerCapture(e.pointerId); cb.seek(X(e), true); } });
    this.cv.addEventListener('pointermove', e => { if (d?.rul) cb.seek(X(e), true); });
    this.cv.addEventListener('pointerup', e => { if (d && !d.rul && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) this.tap(X(e), e.offsetY); d = null; }); this.cv.addEventListener('pointercancel', () => { d = null; });
    for (const h of [this.ha, this.hb]) {
      h.addEventListener('pointerdown', e => { e.preventDefault(); h.setPointerCapture(e.pointerId); h.on = true; cb.edgeStart(); });
      h.addEventListener('pointermove', e => { if (h.on) cb.edge(this.sel + (h.dataset.e === 'b' ? 1 : 0), X(e)); });
      const end = () => { if (h.on) { h.on = false; cb.edgeEnd(); } }; h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
    }
  }
  tap(t, y) {
    if (y > RUL + BLK + 4 && y < RUL + BLK + 4 + CAP) { const o = this.core.srcToOut(t), g = this.core.groups.find(g => o >= g.a - 0.05 && o < g.b + 0.05); if (g && this.core.isOn(t)) return this.cb.caption(g); }
    if (y >= RUL + BLK + 4 + CAP) { const it = this.core.P.items.find(i => t >= i.at - 0.1 && t <= i.at + i.dur + 0.1); if (it) return this.cb.item(it.id); }
    this.select(this.core.segIndex(t)); this.cb.seek(t);
  }
  select(i) { this.sel = i; this.cb.select(i); this.draw(); }
  fit(force) { const w = this.root.clientWidth, D = this.core.srcDur || 1; this.min = w / D; if (force || !this.pps || this.pps < this.min) this.pps = Math.max(this.min, force ? 0 : 14); this.layout(); }
  zoom(k) { const c = this.t * this.pps - this.root.scrollLeft; this.pps = clamp(this.pps * k, this.min, 260); this.layout(); this.root.scrollLeft = this.t * this.pps - c; this.draw(); }
  layout() { this.inn.style.width = Math.max(this.root.clientWidth, Math.ceil(this.core.srcDur * this.pps)) + 'px'; }
  time(t, follow) { this.t = t; const x = t * this.pps; this.ph.style.transform = `translateX(${x}px)`; if (follow) { const w = this.root.clientWidth, s = this.root.scrollLeft; if (x < s + 8 || x > s + w * 0.85) this.root.scrollLeft = x - w * 0.2; } }
  draw() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  paint() {
    const { core } = this, { P } = core, W = this.root.clientWidth, H = RUL + BLK + 4 + CAP + (P.items.length ? ITM : 0), dp = Math.min(2, devicePixelRatio || 1), g = this.g, s = this.root.scrollLeft, k = this.pps; if (!W) return;
    if (this.cv.width !== W * dp || this.cv.height !== H * dp) { this.cv.width = W * dp; this.cv.height = H * dp; this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px'; }
    g.setTransform(dp, 0, 0, dp, 0, 0); g.clearRect(0, 0, W, H); const C = this.C ??= { film: css('--film'), ink: css('--film-ink'), cut: css('--cut'), dim: css('--dim'), hot: css('--hot'), line: css('--line'), text: css('--ink') };
    g.font = '11px Archivo, sans-serif'; g.textBaseline = 'middle'; const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(x => x * k > 58) || 300; g.fillStyle = C.dim;
    for (let t = Math.floor(s / k / step) * step; t * k < s + W; t += step) { const x = t * k - s; g.fillRect(x, 12, 1, 5); g.fillText(step < 1 ? t.toFixed(1).replace('.', ',') : `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`, x + 4, 8); }
    const y0 = RUL;
    P.segs.forEach((b, i) => {
      const x = b.a * k - s, w = (b.b - b.a) * k; if (x > W || x + w < 0) return; const gap = w > 5 ? 1 : 0; g.save(); g.beginPath(); g.roundRect(x + gap / 2, y0, Math.max(1, w - gap), BLK, w > 10 ? 5 : 1); g.clip();
      const c = core.clipAt((b.a + b.b) / 2), m = this.media.get(c.id), L = m?.lev; g.fillStyle = b.on ? C.film : C.cut; g.fillRect(x, y0, w, BLK);
      if (b.on && m?.th?.length) { const tw = THUMB * Math.min(1.8, m.w / m.h), n = m.th.length; for (let q = Math.max(0, Math.floor(-x / tw)); q * tw < w && x + q * tw < W; q++) { const tt = b.a - c.off + (q + 0.5) * tw / k, im = m.th[clamp(Math.floor(tt / c.dur * n), 0, n - 1)]; if (im) g.drawImage(im, x + q * tw, y0, tw + 0.5, THUMB); } }
      if (L) { const lo = m.lo ??= Float32Array.from(L).sort()[Math.floor(L.length * 0.08)], hi = m.hi ??= Float32Array.from(L).sort()[Math.floor(L.length * 0.97)], base = b.on ? y0 + BLK - 3 : y0 + BLK / 2 + 9, A = b.on ? BLK - THUMB - 6 : 18; g.fillStyle = b.on ? C.ink : C.dim; g.globalAlpha = b.on ? 0.85 : 0.5; for (let px = Math.max(0, Math.floor(x)); px < Math.min(W, x + w); px += 2) { const i0 = Math.floor(((px + s) / k - c.off) * 100), i1 = Math.max(i0 + 1, Math.floor(((px + 2 + s) / k - c.off) * 100)); let v = -99; for (let q = i0; q < i1 && q < L.length; q += Math.max(1, (i1 - i0) >> 3)) if (q >= 0 && L[q] > v) v = L[q]; const h = Math.max(1, clamp((v - lo) / (hi - lo || 1), 0, 1) * A); g.fillRect(px, base - h, 1.3, h); } g.globalAlpha = 1; }
      if (!b.on) { g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); for (let q = Math.floor((Math.max(x, 0) + s) / 8) * 8 - s - BLK; q < Math.min(x + w, W); q += 8) { g.moveTo(q, y0 + BLK); g.lineTo(q + BLK, y0); } g.stroke(); }
      if (b.on && b.z && w > 30) { g.fillStyle = C.ink; g.fillRect(x + 4, y0 + 4, 30, 14); g.fillStyle = C.film; g.fillText('×' + b.z.toFixed(2).replace(/0$/, '').replace('.', ','), x + 7, y0 + 11.5); }
      g.restore(); if (i === this.sel) { g.strokeStyle = C.hot; g.lineWidth = 2.5; g.beginPath(); g.roundRect(x + 1.2, y0 + 1.2, Math.max(2, w - 2.4), BLK - 2.4, 5); g.stroke(); }
    });
    for (const b of core.tl.on) if (core.transAt(b)) { const x = b.a * k - s; if (x < -6 || x > W + 6) continue; g.fillStyle = C.hot; g.beginPath(); g.moveTo(x, y0 + BLK - 12); g.lineTo(x + 6, y0 + BLK - 6); g.lineTo(x, y0 + BLK); g.lineTo(x - 6, y0 + BLK - 6); g.fill(); }
    const yc = y0 + BLK + 4; if (P.cap.on) for (const q of core.groups) { const a = P.words[q.ws[0].i].t0, b = P.words[q.ws.at(-1).i].t1, x = a * k - s, w = Math.max(3, (b - a) * k - 1.5); if (x > W || x + w < 0) continue; g.fillStyle = C.line; g.beginPath(); g.roundRect(x, yc, w, CAP - 3, 3); g.fill(); if (w > 26) { g.save(); g.clip(); g.fillStyle = C.text; g.fillText(q.ws.map(e => e.w).join(' '), x + 5, yc + 9); g.restore(); } }
    if (P.items.length) for (const it of P.items) { const x = it.at * k - s, w = Math.max(6, it.dur * P.speed * k); if (x > W || x + w < 0) continue; g.fillStyle = it.id === this.selItem ? C.hot : '#5b8f86'; g.beginPath(); g.roundRect(x, yc + CAP, w, ITM - 4, 3); g.fill(); g.save(); g.clip(); g.fillStyle = '#fff'; g.fillText(it.type === 'text' ? it.text.replace(/\n/g, ' ') : it.name || (it.type === 'image' ? 'Image' : 'Vidéo'), x + 5, yc + CAP + 8); g.restore(); }
    const b = P.segs[this.sel]; for (const [h, t, ok] of [[this.ha, b?.a, this.sel > 0], [this.hb, b?.b, this.sel < P.segs.length - 1]]) { const show = b && ok && b.b - b.a < 1e6; h.style.display = show ? '' : 'none'; if (show) h.style.transform = `translateX(${t * k}px)`; }
    this.time(this.t);
  }
}
