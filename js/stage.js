// Scène : va chercher les bonnes images (clips et inserts) puis les compose. Et lecteur temps réel calé sur le son.
import { Reader, SR } from './media.js';
import { Renderer } from './render.js';
import { buildMix } from './audio.js';

export class Stage {
  constructor(core, media, W, H) { this.core = core; this.media = media; this.r = new Renderer(); this.readers = new Map(); this.W = W; this.H = H; }
  reader(id) {
    const m = this.media.get(id); if (!m?.track) return null; let r = this.readers.get(id); this.n = (this.n || 0) + 1;
    if (!r) { const k = Math.max(this.W / m.w, this.H / m.h) * 1.3; r = new Reader(m, Math.ceil(m.w * k), Math.ceil(m.h * k)); this.readers.set(id, r);
      if (this.readers.size > 4) { let old = null; for (const [k, x] of this.readers) if (k !== id && !this.now?.has(k) && (!old || x.used < old[1].used)) old = [k, x]; if (old) { old[1].close(); this.readers.delete(old[0]); } } } // un téléphone n'ouvre que peu de décodeurs à la fois
    r.used = this.n; return r;
  }
  async fetch(t) {
    const { core } = this, b = core.blockAtOut(t), f = { b, src: null, items: new Map() }, L = this.r.itemsAt(core, t); this.now = new Set([b?.clip.id, ...L.map(i => i.media)]);
    if (b) { const r = this.reader(b.clip.id); if (r) f.src = await r.at(core.outToSrc(t) - b.clip.off); }
    for (const it of L) {
      if (it.type === 'image') f.items.set(it.id, this.media.get(it.media)?.img);
      if (it.type === 'video') { const r = this.reader(it.media), m = this.media.get(it.media); if (r) f.items.set(it.id, await r.at(((it.in || 0) + t - it.o) % m.dur)); }
    }
    return f;
  }
  paint(ctx, W, H, t, f) { this.r.frame(ctx, W, H, this.core, t, f.src, f.b?.clip, f.items); }
  async compose(ctx, W, H, t) { this.paint(ctx, W, H, t, await this.fetch(t)); }
  ahead(t) { // prépare le segment suivant une demi-seconde avant la coupe
    const { core } = this, b = core.blockAtOut(t), on = core.tl.on, n = b && on[on.indexOf(b) + 1];
    if (n && n.o - t < 0.7 && (n.a - b.b > 0.02 || n.clip !== b.clip)) this.reader(n.clip.id)?.prepare(n.a - n.clip.off);
    for (const it of core.P.items) if (it.type === 'video' && !this.now?.has(it.media)) { const o = core.srcToOut(it.at) - t; if (o > 0 && o < 0.7) this.reader(it.media)?.prepare(it.in || 0); }
  }
  close() { for (const r of this.readers.values()) r.close(); this.readers.clear(); }
}

const raf = () => new Promise(r => requestAnimationFrame(r));

export class Player {
  constructor(core, media, canvas) { this.core = core; this.media = media; this.cv = canvas; this.ctx = canvas.getContext('2d', { alpha: false }); this.t = 0; this.playing = false; this.mixVer = -1; this.busy = null; this.want = null; this.onTime = () => {}; this.onState = () => {}; this.size(540, 960); }
  size(W, H) { if (this.cv.width === W && this.cv.height === H && this.stage) return; this.cv.width = W; this.cv.height = H; this.stage?.close(); this.stage = new Stage(this.core, this.media, W, H); }
  reset() { this.stage.close(); this.mixVer = -1; }
  mixKey() { const { P } = this.core; return JSON.stringify([P.segs.filter(s => s.on).map(s => [s.a, s.b, s.tr]), P.clips.map(c => c.id), P.speed, P.audio, P.trans, P.fade]); }
  async seek(t) { // seule la dernière position demandée est rendue
    this.t = Math.max(0, Math.min(t, Math.max(0, this.core.outDur - 1e-3))); this.onTime(this.t);
    if (this.playing) { this._start(); return; } this.want = this.t; if (this.busy) return this.busy;
    this.busy = (async () => { while (this.want !== null) { const x = this.want; this.want = null; try { const f = await this.stage.fetch(x); if (!this.playing) this.stage.paint(this.ctx, this.cv.width, this.cv.height, x, f); } catch (e) { console.warn(e); } } this.busy = null; })(); return this.busy;
  }
  refresh() { return this.seek(this.t); }
  async play() {
    if (this.playing || !this.core.outDur) return; const AC = window.AudioContext || window.webkitAudioContext;
    this.ac ??= new AC({ sampleRate: SR }); this.ac.resume(); this.playing = true; this.onState('prep');
    if (this.t >= this.core.outDur - 0.05) this.t = 0;
    const v = this.mixKey(); if (this.mixVer !== v) { const m = await buildMix(this.core, this.media); this.buf = this.ac.createBuffer(2, m[0].length, SR); this.buf.copyToChannel(m[0], 0); this.buf.copyToChannel(m[1], 1); this.mixVer = v; }
    if (!this.playing) return; await this.busy; await this.stage.fetch(this.t).catch(() => {}); if (!this.playing) return;
    this._start(); this.onState('play'); this._loop();
  }
  _start() { this._stopSrc(); const s = this.src = this.ac.createBufferSource(); s.buffer = this.buf; s.connect(this.ac.destination); this.t0 = this.ac.currentTime + 0.03 - this.t; s.start(this.ac.currentTime + 0.03, this.t); this.last = this.t - 1; }
  _stopSrc() { try { this.src?.stop(); } catch { /* pas démarré */ } this.src = null; }
  clock() { return Math.max(0, this.ac.currentTime - this.t0 - (this.ac.outputLatency || 0)); }
  pause() { if (!this.playing) return; this.playing = false; if (this.src) this.t = Math.min(this.clock(), this.core.outDur - 1e-3); this._stopSrc(); this.onState('pause'); this.onTime(this.t); }
  async _loop() {
    const fps = 30, id = this.loopId = {}; this.drops = 0;
    while (this.playing && this.loopId === id) {
      const now = this.clock(), dur = this.core.outDur; if (now >= dur - 0.02) { this.pause(); this.t = Math.max(0, dur - 1e-3); this.onTime(this.t); break; }
      let t = this.last + 1 / fps; if (t < now || this.last < now - 1) { if (this.last > 0 && t < now - 0.1) this.drops++; t = now; }
      this.stage.ahead(t); let f; try { f = await this.stage.fetch(Math.min(t, dur - 1e-3)); } catch (e) { console.warn(e); await raf(); continue; }
      while (this.playing && this.clock() < t - 0.008) await raf(); if (!this.playing || this.loopId !== id) break;
      this.stage.paint(this.ctx, this.cv.width, this.cv.height, t, f); this.last = t; this.t = t; this.onTime(t); if (this.clock() - t < 0.004) await raf();
    }
  }
}
