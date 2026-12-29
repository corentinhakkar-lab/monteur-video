// Lecture des fichiers : pistes, images à la demande, son en PCM 48 kHz.
import * as MB from '../lib/mediabunny.min.mjs';
export { MB };
export const SR = 48000;

export class Unsupported extends Error {}

export async function openMedia(file, { audio = true, onProgress } = {}) {
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  let track;
  try { track = await input.getPrimaryVideoTrack(); } catch { throw new Unsupported("Ce fichier n'est pas une vidéo lisible (MP4, MOV, WebM ou MKV)."); }
  if (!track) throw new Unsupported("Ce fichier ne contient pas d'image vidéo.");
  if (!('VideoDecoder' in self)) throw new Unsupported('Ce navigateur ne sait pas décoder la vidéo image par image. Mets-le à jour, ou utilise Chrome, Edge ou Safari récent.');
  if (!await track.canDecode()) {
    const c = await track.getCodec();
    throw new Unsupported(c === 'hevc' ? "Cette vidéo est en HEVC (H.265), que ce navigateur ne lit pas. Sur iPhone : Réglages › Appareil photo › Formats › « Le plus compatible », ou ouvre l'outil dans Safari." : `Ce navigateur ne lit pas le format ${c || 'de cette vidéo'}.`);
  }
  const first = await track.getFirstTimestamp();
  const vEnd = await track.computeDuration();
  const w = await track.getDisplayWidth(), h = await track.getDisplayHeight();
  const m = { file, input, track, first, dur: vEnd - Math.max(0, first), w, h, pcm: null };
  if (audio) m.pcm = await decodeAudio(input, file, first, m.dur, onProgress);
  return m;
}

async function decodeAudio(input, file, first, dur, onProgress) {
  const at = await input.getPrimaryAudioTrack();
  if (!at) return null;
  let bufs = [], sr = await at.getSampleRate(), ch = Math.min(2, await at.getNumberOfChannels());
  const N = Math.ceil(dur * sr) + 1; let out = null;
  const put = (ab, t) => {
    if (!out) out = Array.from({ length: ch }, () => new Float32Array(N));
    const p = Math.round((t - first) * sr);
    for (let c = 0; c < ch; c++) { const d = ab.getChannelData(Math.min(c, ab.numberOfChannels - 1)); const s = Math.max(0, -p), e = Math.min(d.length, N - p); if (e > s) out[c].set(d.subarray(s, e), p + s); }
  };
  if ('AudioDecoder' in self && await at.canDecode()) {
    for await (const { buffer, timestamp } of new MB.AudioBufferSink(at).buffers()) { put(buffer, timestamp); onProgress?.(Math.min(1, (timestamp - first) / dur)); }
  } else {
    // Navigateurs sans AudioDecoder : on isole la piste son puis on laisse le navigateur la décoder.
    const o = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
    const cv = await MB.Conversion.init({ input, output: o, video: { discard: true }, showWarnings: false });
    await cv.execute();
    const ac = new OfflineAudioContext(ch, 1, sr); const ab = await ac.decodeAudioData(o.target.buffer);
    out = null; const t0 = await at.getFirstTimestamp(); put(ab, Math.max(t0, first));
  }
  if (!out) return null;
  if (sr !== SR) out = await resample(out, sr, SR);
  if (out.length === 2) { let diff = 0; for (let i = 0; i < out[0].length; i += 97) diff = Math.max(diff, Math.abs(out[0][i] - out[1][i])); if (diff < 1e-4) out = [out[0]]; }
  return out;
}

export async function resample(chs, from, to) {
  const n = Math.ceil(chs[0].length * to / from), ac = new OfflineAudioContext(chs.length, n, to);
  const b = ac.createBuffer(chs.length, chs[0].length, from); chs.forEach((c, i) => b.copyToChannel(c, i));
  const s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start();
  const r = await ac.startRendering(); return chs.map((_, i) => r.getChannelData(i).slice());
}

export async function decodeMusic(file) {
  const ac = new OfflineAudioContext(2, 1, SR), b = await ac.decodeAudioData(await file.arrayBuffer());
  return Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i).slice());
}

// Donne l'image visible à un instant. Rapide quand on avance ; se repositionne tout seul sur un saut.
export class Reader {
  constructor(m, maxW, maxH) {
    this.m = m; this.sink = new MB.VideoSampleSink(m.track);
    const k = Math.min(1, maxW / m.w, maxH / m.h);
    this.cv = document.createElement('canvas'); this.cv.width = Math.max(2, Math.round(m.w * k)); this.cv.height = Math.max(2, Math.round(m.h * k));
    this.g = this.cv.getContext('2d', { alpha: false }); this.cur = this.peek = this.gen = null; this.drawn = null; this.lock = Promise.resolve(); this.ahead = null;
  }
  at(t) { const p = this.lock.then(() => this._at(t)); this.lock = p.catch(() => {}); return p; }
  async _open(ts) { const gen = this.sink.samples(ts); const a = (await gen.next()).value || null; const b = a ? (await gen.next()).value || null : null; return { gen, cur: a, peek: b, ts }; }
  prepare(t) { // ouvre d'avance le segment suivant pour que les coupes soient fluides à la lecture
    const ts = this.m.first + t; if (this.ahead && Math.abs(this.ahead.ts - ts) < 1e-3) return;
    this._drop(this.ahead); const a = { ts }; a.p = this._open(ts).catch(() => null); this.ahead = a;
  }
  _drop(a) { if (a) a.p?.then(o => { o?.cur?.close(); o?.peek?.close(); o?.gen.return?.(); }); }
  async _at(t) {
    const ts = this.m.first + Math.max(0, Math.min(t, this.m.dur - 1e-3));
    const far = !this.cur || ts < this.cur.timestamp - 1e-4 || (this.peek && ts > this.peek.timestamp + 0.8);
    if (far) {
      let o = null; const a = this.ahead;
      if (a && ts >= a.ts - 0.05 && ts < a.ts + 0.8) { this.ahead = null; o = await a.p; }
      this._free(); if (!o) o = await this._open(ts);
      this.gen = o.gen; this.cur = o.cur; this.peek = o.peek;
      if (!this.cur) { this.cur = await this.sink.getSample(ts); if (!this.cur) return this.cv; }
    }
    while (this.peek && this.peek.timestamp <= ts + 1e-4) { this.cur.close(); this.cur = this.peek; this.peek = null; this.peek = (await this.gen.next()).value || null; }
    if (this.drawn !== this.cur.timestamp) { this.cur.draw(this.g, 0, 0, this.cv.width, this.cv.height); this.drawn = this.cur.timestamp; }
    return this.cv;
  }
  _free() { this.cur?.close(); this.peek?.close(); this.gen?.return?.(); this.cur = this.peek = this.gen = null; }
  close() { this.lock = this.lock.then(() => { this._free(); this._drop(this.ahead); this.ahead = null; }); }
}

export async function thumbs(m, n, h) {
  const sink = new MB.CanvasSink(m.track, { height: h, fit: 'fill', poolSize: 0 }), out = [];
  const ts = Array.from({ length: n }, (_, i) => m.first + m.dur * (i + 0.5) / n);
  for await (const r of sink.canvasesAtTimestamps(ts)) out.push(r?.canvas || null);
  return out;
}
