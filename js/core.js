// État du projet, coupes et correspondance entre temps source et temps monté.
// Les clips sont mis bout à bout sur un « temps source » continu. Les segments (segs)
// forment une partition complète de ce temps : chaque segment est gardé (on) ou coupé.

export const defaults = () => ({
  v: 1,
  q: 0,                 // numéro de la quête montée, 0 = montage libre
  clips: [],            // {id,name,dur,w,h,off,fx,fy}
  segs: [],             // {a,b,on,man?,z?,tr?}
  words: [],            // {t0,t1,w,hl?,br?}   temps source
  items: [],            // {id,type,at,dur,...} at = temps source
  sil: { sens: 50, min: 0.35, pad: 0.1 },
  zoom: { mode: 'cut', amt: 0.12 },
  look: { name: 'naturel', bright: 0, contrast: 0, sat: 0, temp: 0, vig: 0, grain: 0, sharp: 0 },
  trans: { type: 'none', where: 'all', sfx: 'none' },
  fade: { in: false, out: false },
  bar: { on: false, color: '#ff4f3a', pos: 'top' },
  cap: { on: true, preset: 'impact', font: 'Montserrat', weight: 900, size: 7.4, color: '#ffffff', hl: '#ffd84d', upper: true, max: 3, y: 0.7, stroke: 1, shadow: 1, band: 0, bandColor: '#000000', active: 'color', reveal: false, anim: 'pop', offset: 0, punct: false },
  audio: { voice: 0, clean: 0, comp: true, norm: true, music: null, musicVol: 25, duck: true, sfxVol: 60 },
  fmt: { ratio: '9:16', fit: 'cover', res: 1080, fps: 30, q: 'high' },
  speed: 1,
  target: 45,
});

export const RATIOS = { '9:16': [9, 16], '4:5': [4, 5], '1:1': [1, 1], '16:9': [16, 9] };
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const splitWords = t => t.trim().replace(/[^\S\n]+([?!:;»])/g, '\u00a0$1').replace(/([«])[^\S\n]+/g, '$1\u00a0').split(/[^\S\u00a0\u202f]+/).filter(Boolean); // garde l'espace insécable avant « : ; ! ? »
export const uid = () => Math.random().toString(36).slice(2, 9);

export class Core {
  constructor() { this.P = defaults(); this.ver = 0; this.undoS = []; this.redoS = []; this.on = new Set(); this._tl = null; }

  // --- historique ---
  snap() { return JSON.stringify(this.P); }
  edit(fn, key) {
    const before = this.snap();
    const r = fn(this.P);
    if (!key || key !== this._key || Date.now() - this._keyAt > 900) {
      this.undoS.push(before); if (this.undoS.length > 80) this.undoS.shift();
    }
    this._key = key; this._keyAt = Date.now();
    this.redoS.length = 0; this.touch(); return r;
  }
  touch(silent) { this.ver++; this._tl = null; this._gr = null; if (!silent) for (const f of this.on) f(); }
  undo() { if (!this.undoS.length) return false; this.redoS.push(this.snap()); this.P = JSON.parse(this.undoS.pop()); this._key = null; this.touch(); return true; }
  redo() { if (!this.redoS.length) return false; this.undoS.push(this.snap()); this.P = JSON.parse(this.redoS.pop()); this._key = null; this.touch(); return true; }
  load(P) { const d = defaults(); for (const k in d) if (P[k] !== undefined) d[k] = (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) ? { ...d[k], ...P[k] } : P[k]; this.P = d; this.undoS = []; this.redoS = []; this.touch(); }

  // --- temps ---
  get srcDur() { const c = this.P.clips.at(-1); return c ? c.off + c.dur : 0; }
  get tl() {
    if (this._tl) return this._tl;
    const v = this.P.speed, on = []; let o = 0, n = 0;
    this.P.segs.forEach((s, i) => {
      if (!s.on) return;
      const d = (s.b - s.a) / v, prev = on.at(-1), clip = this.clipAt((s.a + s.b) / 2);
      const cut = !!prev && (s.a - prev.b > 0.02 || prev.clip !== clip);
      if (cut) n++;
      on.push({ a: s.a, b: s.b, o, d, i, cut, n, clip, newClip: !!prev && prev.clip !== clip, z: s.z, tr: s.tr });
      o += d;
    });
    return this._tl = { on, dur: o };
  }
  get outDur() { return this.tl.dur; }
  clipAt(t) { const c = this.P.clips; for (let i = c.length - 1; i > 0; i--) if (t >= c[i].off) return c[i]; return c[0]; }
  segIndex(t) { const s = this.P.segs; let lo = 0, hi = s.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m].a <= t) lo = m; else hi = m - 1; } return lo; }
  blockAtOut(o) { const on = this.tl.on; if (!on.length) return null; let lo = 0, hi = on.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (on[m].o <= o + 1e-7) lo = m; else hi = m - 1; } return on[lo]; }
  outToSrc(o) { const b = this.blockAtOut(o); return b ? clamp(b.a + (o - b.o) * this.P.speed, b.a, b.b) : 0; }
  srcToOut(t) { // un instant coupé renvoie au début du prochain segment gardé
    const on = this.tl.on; if (!on.length) return 0;
    let lo = 0, hi = on.length; while (lo < hi) { const m = (lo + hi) >> 1; if (on[m].b > t) hi = m; else lo = m + 1; }
    if (lo === on.length) return this.tl.dur;
    return on[lo].o + Math.max(0, t - on[lo].a) / this.P.speed;
  }
  transAt(b) { // transition jouée au début du bloc b, ou null
    if (!b || b === this.tl.on[0]) return null;
    if (b.tr) return b.tr === 'none' ? null : b.tr;
    const { type, where } = this.P.trans;
    if (!b.cut || (where === 'clips' && !b.newClip)) return null;
    return type === 'none' ? (this.P.trans.sfx !== 'none' ? 'son' : null) : type;
  }
  isOn(t) { const s = this.P.segs[this.segIndex(t)]; return !!s && s.on; }

  // --- segments ---
  resetSegs() { this.P.segs = this.P.clips.map(c => ({ a: c.off, b: c.off + c.dur, on: true })); }
  split(t) {
    const S = this.P.segs, i = this.segIndex(t), s = S[i];
    if (!s || t - s.a < 0.03 || s.b - t < 0.03) return false;
    S.splice(i, 1, { ...s, b: t }, { ...s, a: t, man: 1, tr: undefined }); return true;
  }
  setRange(a, b, on) { // garder ou couper [a,b]
    this.split(a); this.split(b);
    for (const s of this.P.segs) { const m = (s.a + s.b) / 2; if (m > a && m < b) s.on = on; }
    this.tidy();
  }
  tidy() {
    const out = [];
    for (const s of this.P.segs) {
      if (s.b - s.a < 1e-4) continue;
      const p = out.at(-1);
      if (p && p.on === s.on && this.clipAt((p.a + p.b) / 2) === this.clipAt((s.a + s.b) / 2) && (!s.on || (!s.man && !s.z && !s.tr))) p.b = s.b;
      else out.push(s);
    }
    this.P.segs = out;
  }
  moveEdge(i, t) { // déplace la frontière entre segs[i-1] et segs[i]
    const S = this.P.segs, L = S[i - 1], R = S[i]; if (!L || !R) return;
    if (this.P.clips.some(c => Math.abs(c.off - R.a) < 1e-6)) return;
    t = clamp(t, L.a + 0.04, R.b - 0.04); L.b = t; R.a = t;
  }
  setKeeps(keeps) { // keeps : intervalles gardés, triés, sur tout le temps source
    const S = [];
    for (const c of this.P.clips) {
      let t = c.off; const end = c.off + c.dur;
      for (const [a0, b0] of keeps) {
        const a = Math.max(a0, c.off), b = Math.min(b0, end); if (b - a < 0.05) continue;
        if (a - t > 0.02) S.push({ a: t, b: a, on: false }); else if (S.length && a > t) S.at(-1).b = a;
        S.push({ a: a - t > 0.02 ? a : t, b, on: true }); t = b;
      }
      if (end - t > 0.02) S.push({ a: t, b: end, on: false }); else if (S.length) S.at(-1).b = end;
    }
    this.P.segs = S;
  }

  // --- clips ---
  relayout(order) { // réordonne ou retire des clips en gardant coupes, mots et éléments attachés
    const old = this.P.clips.map(c => ({ ...c })), P = this.P; let off = 0;
    const next = order.map(id => old.find(c => c.id === id)).filter(Boolean);
    const map = new Map(); for (const c of next) { map.set(c.id, off - c.off); off += c.dur; }
    const at = t => { let r = old[0]; for (const c of old) if (t >= c.off - 1e-6) r = c; return r; };
    const shift = t => map.get(at(t)?.id);
    P.segs = P.segs.filter(s => shift((s.a + s.b) / 2) !== undefined).map(s => { const d = shift((s.a + s.b) / 2); return { ...s, a: s.a + d, b: s.b + d }; }).sort((x, y) => x.a - y.a);
    P.words = P.words.filter(w => shift(w.t0) !== undefined).map(w => { const d = shift(w.t0); return { ...w, t0: w.t0 + d, t1: w.t1 + d }; }).sort((x, y) => x.t0 - y.t0);
    P.items = P.items.filter(w => shift(w.at) !== undefined).map(w => ({ ...w, at: w.at + shift(w.at) }));
    P.clips = next.map(c => ({ ...c, off: c.off + map.get(c.id) }));
  }

  // --- sous-titres ---
  get groups() {
    if (this._gr) return this._gr;
    const { cap, words, speed } = this.P, G = []; let g = null, prev = null;
    words.forEach((w, i) => {
      const m = (w.t0 + w.t1) / 2, s = this.P.segs[this.segIndex(m)];
      if (!s || !s.on) return;
      const a = this.srcToOut(clamp(w.t0, s.a, s.b)) + cap.offset, b = this.srcToOut(s.a) + (clamp(w.t1, s.a, s.b) - s.a) / speed + cap.offset;
      const e = { i, w: w.w, a, b: Math.max(b, a + 0.05), hl: w.hl };
      const clip = this.clipAt(m);
      let brk = !g || clip !== g.clip;
      if (!brk && w.br === 1) brk = true;
      else if (!brk && w.br !== -1) {
        const chars = g.ws.reduce((n, x) => n + x.w.length + 1, 0) + w.w.length;
        brk = g.ws.length >= cap.max || chars > Math.max(14, cap.max * 7.5) || a - g.ws.at(-1).b > 0.65 || /[.?!…]["»”’']*$/.test(prev.w) || (/[,;:]$/.test(prev.w) && g.ws.length >= cap.max * 0.6);
      }
      if (brk) { g = { ws: [], a, clip }; G.push(g); }
      g.ws.push(e); g.b = e.b; prev = w;
    });
    for (let k = 0; k < G.length; k++) {
      const n = G[k + 1], x = G[k]; x.a = Math.max(0, x.a);
      x.b = Math.min(x.b + 0.3, n ? n.a : this.outDur); if (n && n.a - x.b < 0.25) x.b = n.a; if (x.b <= x.a) x.b = x.a + 0.05;
    }
    return this._gr = G;
  }
  freezeGroup(g) { // fige le découpage de ce sous-titre
    const W = this.P.words; g.ws.forEach((e, k) => { W[e.i].br = k ? -1 : 1; });
    const G = this.groups, n = G[G.indexOf(g) + 1]; if (n) W[n.ws[0].i].br = 1;
  }
  setGroupText(g, text) {
    const W = this.P.words, parts = splitWords(text); this.freezeGroup(g);
    const i0 = g.ws[0].i, i1 = g.ws.at(-1).i;
    if (parts.length === g.ws.length) { g.ws.forEach((e, k) => { W[e.i].w = parts[k]; }); return; }
    if (!parts.length) { W.splice(i0, i1 - i0 + 1); return; }
    const t0 = W[i0].t0, t1 = W[i1].t1, len = parts.reduce((n, p) => n + p.length + 1.5, 0); let t = t0;
    const add = parts.map((p, k) => { const d = (t1 - t0) * (p.length + 1.5) / len, o = { t0: t, t1: t + d, w: p, br: k ? -1 : 1 }; for (const f of ['est', 'srt']) if (W[i0][f]) o[f] = 1; t += d; return o; });
    W.splice(i0, i1 - i0 + 1, ...add);
  }
}

// --- importer / exporter SRT ---
export function parseSRT(txt) {
  const T = s => { const m = s.match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/); return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +(m[4].padEnd(3, '0').slice(0, 3)) / 1000 : 0; };
  const out = [];
  for (const blk of txt.replace(/\r/g, '').split(/\n\s*\n/)) {
    const L = blk.split('\n'), k = L.findIndex(l => l.includes('-->')); if (k < 0) continue;
    const [x, y] = L[k].split('-->'); const text = L.slice(k + 1).join(' ').replace(/<[^>]+>|\{[^}]+\}/g, '').trim(); if (text) out.push({ a: T(x), b: T(y), text });
  }
  return out;
}
export function toSRT(groups, upper) {
  const f = t => { const ms = Math.round(t * 1000), p = (n, k = 2) => String(n).padStart(k, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  return groups.map((g, i) => `${i + 1}\n${f(g.a)} --> ${f(g.b)}\n${g.ws.map(w => w.w).join(' ')}\n`).join('\n');
}
