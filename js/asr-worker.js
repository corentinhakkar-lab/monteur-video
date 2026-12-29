// Reconnaissance vocale française dans un fil séparé : modèle NVIDIA NeMo FastConformer (CTC), exécuté par ONNX Runtime.
let session = null, toks = null, base = '';
const FR0 = 0, FR1 = 1024, BLANK = 1024; // vocabulaire du modèle : 0 inconnu, 1 à 1023 morceaux de mots, 1024 vide
const post = (type, o = {}) => postMessage({ type, ...o });

const idb = (mode, fn) => new Promise((res, rej) => { let q; try { q = indexedDB.open('monteur-voix', 1); } catch (e) { return rej(e); } q.onupgradeneeded = () => q.result.createObjectStore('m'); q.onerror = () => rej(q.error); q.onsuccess = () => { const db = q.result, tx = db.transaction('m', mode), r = fn(tx.objectStore('m')); tx.oncomplete = () => { db.close(); res(r.result); }; tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); }; }; });

async function load() {
  if (session) return; importScripts(base + 'ort.wasm.min.js');
  const man = await (await fetch(base + 'manifest.json')).json(), all = new Uint8Array(man.total); let got = 0;
  for (const { f, size } of man.files) {
    const key = man.version + '/' + f; let b = null; try { b = await idb('readonly', s => s.get(key)); } catch { /* pas de stockage */ }
    if (b && b.byteLength === size) { all.set(new Uint8Array(b), got); got += size; post('load', { f: got / man.total, cached: true }); continue; }
    const r = await fetch(base + f); if (!r.ok) throw new Error('Téléchargement du modèle vocal impossible (' + r.status + ').'); const rd = r.body.getReader(), at = got;
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (got + value.length - at > size) throw new Error('Fichier du modèle vocal incorrect.'); all.set(value, got); got += value.length; post('load', { f: got / man.total }); }
    if (got - at !== size) throw new Error('Téléchargement du modèle vocal interrompu. Relance la transcription.');
    try { await idb('readwrite', s => s.put(all.slice(at, got).buffer, key)); } catch { /* espace insuffisant : on retéléchargera */ }
  }
  toks = (await (await fetch(base + 'tokens.txt')).text()).split('\n').map(l => l.slice(0, l.lastIndexOf(' ')));
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1; ort.env.wasm.wasmPaths = base;
  post('init'); session = await ort.InferenceSession.create(all, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

// --- spectrogramme mel, mêmes réglages que NeMo ---
const NFFT = 512, WIN = 400, HOP = 160, MEL = 80; let bank = null, win = null, fft = null;
function setup() {
  if (bank) return; const m = f => f < 1000 ? f * 3 / 200 : 15 + Math.log(f / 1000) * 27 / Math.log(6.4), h = z => z < 15 ? z * 200 / 3 : 1000 * Math.exp((z - 15) * Math.log(6.4) / 27), top = m(8000), P = Array.from({ length: MEL + 2 }, (_, i) => h(top * i / (MEL + 1)));
  bank = Array.from({ length: MEL }, (_, i) => { const [a, b, c] = [P[i], P[i + 1], P[i + 2]], n = 2 / (c - a), w = []; for (let k = 0; k <= NFFT / 2; k++) { const f = k * 16000 / NFFT, v = Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))) * n; if (v > 0) w.push([k, v]); } return w; });
  win = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1)));
  const N = NFFT, C = new Float32Array(N / 2), S = new Float32Array(N / 2), R = new Uint16Array(N); for (let i = 0; i < N / 2; i++) { C[i] = Math.cos(2 * Math.PI * i / N); S[i] = -Math.sin(2 * Math.PI * i / N); } for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); R[i] = r; }
  fft = (re, im) => { for (let i = 0; i < N; i++) { const j = R[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } } for (let s = 2; s <= N; s <<= 1) { const h2 = s >> 1, st = N / s; for (let i = 0; i < N; i += s) for (let j = 0, k = 0; j < h2; j++, k += st) { const a = i + j, b = a + h2, xr = re[b] * C[k] - im[b] * S[k], xi = re[b] * S[k] + im[b] * C[k]; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } } };
}
function features(x) {
  setup(); const n = x.length, T = Math.floor(n / HOP) + 1, F = new Float32Array(MEL * T), y = new Float32Array(n); y[0] = x[0]; for (let i = 1; i < n; i++) y[i] = x[i] - 0.97 * x[i - 1];
  const re = new Float32Array(NFFT), im = new Float32Array(NFFT), off = (NFFT - WIN) / 2, pw = new Float32Array(NFFT / 2 + 1);
  for (let t = 0; t < T; t++) { re.fill(0); im.fill(0); const p = t * HOP - NFFT / 2 + off; for (let i = 0; i < WIN; i++) { const q = p + i; if (q >= 0 && q < n) re[off + i] = y[q] * win[i]; } fft(re, im); for (let k = 0; k <= NFFT / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k]; for (let m = 0; m < MEL; m++) { let s = 0; for (const [k, w] of bank[m]) s += pw[k] * w; F[m * T + t] = Math.log(s + 5.9604645e-8); } }
  for (let m = 0; m < MEL; m++) { let a = 0, v = 0; for (let t = 0; t < T; t++) a += F[m * T + t]; a /= T; for (let t = 0; t < T; t++) v += (F[m * T + t] - a) ** 2; const s = Math.sqrt(v / Math.max(1, T - 1)) + 1e-5; for (let t = 0; t < T; t++) F[m * T + t] = (F[m * T + t] - a) / s; }
  return [F, T];
}

async function run(x) { // → [{s, f, l}] morceaux de mots et trame (80 ms)
  const [F, T] = features(x), r = await session.run({ audio_signal: new ort.Tensor('float32', F, [1, MEL, T]), length: new ort.Tensor('int64', BigInt64Array.from([BigInt(T)]), [1]) });
  const lp = r.logprobs.data, [, N, V] = r.logprobs.dims, out = []; let prev = -1;
  for (let f = 0; f < N; f++) { let b = BLANK, bv = lp[f * V + BLANK]; for (let k = FR0 + 1; k < FR1; k++) if (lp[f * V + k] > bv) { bv = lp[f * V + k]; b = k; } if (b !== BLANK && b !== prev) out.push({ s: toks[b], f, l: f }); else if (b !== BLANK && out.length) out.at(-1).l = f; prev = b; }
  return [out, N, T];
}

onmessage = async ({ data }) => {
  try {
    base = data.base; await load(); const t0 = performance.now(); let done = 0; const total = data.chunks.reduce((n, c) => n + c.pcm.length, 0), words = [];
    for (const { pcm, t } of data.chunks) {
      const [tk, N] = await run(pcm), dt = pcm.length / 16000 / Math.max(1, N); let w = null;
      for (const k of tk) { if (k.s.startsWith('▁') || !w) { if (w) words.push(w); w = { w: '', t0: null, t1: 0 }; } const s = k.s.replace(/^▁/, ''), son = /[\p{L}\p{N}]/u.test(s); w.w += s; if (son || w.t0 === null) { if (son && !w.ok) { w.t0 = t + k.f * dt; w.ok = 1; } w.t0 ??= t + k.f * dt; w.t1 = t + (k.l + 1) * dt; } }
      if (w) words.push(w); done += pcm.length; post('run', { f: done / total });
    }
    post('done', { words: words.filter(w => w.ok).map(({ w, t0, t1 }) => ({ w, t0, t1 })), ms: performance.now() - t0 });
  } catch (e) { post('error', { message: String(e?.message || e) }); }
};
