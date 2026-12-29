// Son : détection des blancs, nettoyage, vitesse sans changer la voix, musique, bruitages, volume final.
import { SR } from './media.js';
import { clamp } from './core.js';

// --- niveau sonore par tranche de 10 ms, en dB ---
export const HOP = 480;
export function levels(pcm) {
  const x = pcm[0], y = pcm[1], n = Math.floor(x.length / HOP), L = new Float32Array(n);
  let hp = 0, px = 0; // passe-haut léger : ignore les grondements et le souffle du vent
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * HOP, e = j + HOP; j < e; j++) { const v = y ? (x[j] + y[j]) / 2 : x[j]; hp = 0.985 * (hp + v - px); px = v; s += hp * hp; } L[i] = 10 * Math.log10(s / HOP + 1e-10); }
  return L;
}
const pct = (a, p) => { const s = Float32Array.from(a).sort(); return s[clamp(Math.floor(p * s.length), 0, s.length - 1)]; };

export function threshold(L, sens) { // sens 0..100 : plus haut = coupe davantage
  const lo = Math.max(-75, pct(L, 0.08)), hi = Math.max(lo + 6, pct(L, 0.92));
  return lo + (hi - lo) * (0.12 + 0.55 * sens / 100);
}

// Intervalles de parole (en s) dans un clip. words : mots reconnus, jamais coupés.
export function speech(L, { sens, min, pad }, words = []) {
  const n = L.length, on = new Uint8Array(n), th = threshold(L, sens);
  for (let i = 1; i < n - 1; i++) on[i] = (L[i - 1] + L[i] + L[i + 1]) / 3 > th ? 1 : 0;
  // un bruit bref et isolé (clic, choc) n'est pas de la parole
  for (let i = 0; i < n;) { if (!on[i]) { i++; continue; } let j = i; while (j < n && on[j]) j++; if (j - i < 6) on.fill(0, i, j); i = j; }
  for (const w of words) on.fill(1, clamp(Math.floor(w.t0 * 100), 0, n), clamp(Math.ceil(w.t1 * 100), 0, n));
  const R = [];
  for (let i = 0; i < n;) { if (!on[i]) { i++; continue; } let j = i; while (j < n && on[j]) j++; R.push([i / 100, j / 100]); i = j; }
  const out = [], end = n / 100;
  for (const [a, b] of R) { const p = out.at(-1); if (p && a - p[1] < min) p[1] = b; else out.push([a, b]); }
  const res = [];
  for (const [a, b] of out) { if (b - a < 0.12) continue; const x = Math.max(0, a - pad * 0.7), y = Math.min(end, b + pad * 1.3), p = res.at(-1); if (p && x - p[1] < 0.06) p[1] = y; else res.push([x, y]); }
  return res;
}

// --- FFT réelle simple (radix 2) ---
export function makeFFT(N) {
  const cos = new Float32Array(N / 2), sin = new Float32Array(N / 2), rev = new Uint32Array(N), bits = Math.log2(N);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  return (re, im, inv) => {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, st = N / s; for (let i = 0; i < N; i += s) for (let j = 0, k = 0; j < h; j++, k += st) { const wr = cos[k], wi = inv ? sin[k] : -sin[k], a = i + j, b = a + h, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
    if (inv) for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N; }
  };
}

const NF = 1024, NH = 256, breathe = () => new Promise(r => setTimeout(r));
const hann = Float32Array.from({ length: NF }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NF));

export function noiseProfile(pcm, L) { // spectre moyen des moments les plus calmes
  const x = pcm[0], fft = makeFFT(NF), P = new Float32Array(NF / 2 + 1), th = pct(L, 0.12); let n = 0;
  const cand = []; for (let i = 2; i < L.length - 4; i++) if (L[i] <= th && L[i + 1] <= th + 2 && L[i] > -95) cand.push(i);
  const step = Math.max(1, Math.floor(cand.length / 240)), re = new Float32Array(NF), im = new Float32Array(NF);
  for (let c = 0; c < cand.length; c += step) { const p = cand[c] * HOP; if (p + NF > x.length) break; for (let i = 0; i < NF; i++) { re[i] = x[p + i] * hann[i]; im[i] = 0; } fft(re, im); for (let k = 0; k <= NF / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k]; n++; }
  if (!n) return null; for (let k = 0; k < P.length; k++) P[k] /= n; return P;
}

async function denoise(x, prof, amount) {
  const fft = makeFFT(NF), out = new Float32Array(x.length + NF), re = new Float32Array(NF), im = new Float32Array(NF), G = new Float32Array(NF / 2 + 1).fill(1);
  const floor = Math.pow(10, -(6 + 18 * amount) / 20), over = 1.2 + 2.2 * amount;
  for (let p = -NF + NH, f = 0; p < x.length; p += NH, f++) {
    for (let i = 0; i < NF; i++) { const q = p + i; re[i] = q >= 0 && q < x.length ? x[q] * hann[i] : 0; im[i] = 0; }
    fft(re, im); const pr = prof(p + NF / 2);
    if (pr) for (let k = 0; k <= NF / 2; k++) {
      const e = re[k] * re[k] + im[k] * im[k], g = Math.max(floor, Math.sqrt(Math.max(0, 1 - over * pr[k] / (e + 1e-12))));
      G[k] = g > G[k] ? G[k] + (g - G[k]) * 0.7 : G[k] + (g - G[k]) * 0.25; // évite le « bruit musical »
      re[k] *= G[k]; im[k] *= G[k]; if (k && k < NF / 2) { re[NF - k] *= G[k]; im[NF - k] *= G[k]; }
    }
    fft(re, im, true);
    for (let i = 0; i < NF; i++) { const q = p + i; if (q >= 0) out[q] += re[i] * hann[i] / 1.5; }
    if (f % 1500 === 1499) await breathe();
  }
  return out.subarray(0, x.length);
}

// WSOLA : accélère ou ralentit sans changer la hauteur de la voix
export function stretch(chs, speed) {
  if (Math.abs(speed - 1) < 1e-3) return chs;
  const W = 1440, H = 720, S = 360, x = chs[0], n = Math.floor(x.length / speed), out = chs.map(() => new Float32Array(n + W)); let prev = 0;
  const win = Float32Array.from({ length: W }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / W));
  for (let o = 0; o < n; o += H) {
    const ideal = Math.round(o * speed); let best = ideal;
    if (o) {
      const nat = prev + H; let bs = -Infinity;
      const score = c => { if (c < 0 || c + W >= x.length || nat + W >= x.length) return -Infinity; let s = 0, e = 1e-6; for (let i = 0; i < H; i += 6) { s += x[c + i] * x[nat + i]; e += x[c + i] * x[c + i]; } return s / Math.sqrt(e); };
      for (let d = -S; d <= S; d += 8) { const s = score(ideal + d); if (s > bs) { bs = s; best = ideal + d; } }
      const b0 = best; for (let d = -7; d <= 7; d++) { const s = score(b0 + d); if (s > bs) { bs = s; best = b0 + d; } }
    }
    for (let c = 0; c < chs.length; c++) for (let i = 0; i < W; i++) { const q = best + i; if (q >= 0 && q < x.length) out[c][o + i] += chs[c][q] * (o ? win[i] : i < H ? 1 : win[i]); }
    prev = best;
  }
  return out.map(c => c.subarray(0, n));
}

// Mesure de volume selon ITU-R BS.1770 (coefficients donnés pour 48 kHz)
export function lufs(chs) {
  const B1 = [1.53512485958697, -2.69169618940638, 1.19839281085285], A1 = [-1.69065929318241, 0.73248077421585], B2 = [1, -2, 1], A2 = [-1.99004745483398, 0.99007225036621];
  const bl = 4800, nb = Math.floor(chs[0].length / bl), E = new Float64Array(nb);
  for (const x of chs) {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < nb; i++) { let s = 0; for (let j = i * bl, e = j + bl; j < e; j++) { const w = x[j] - A1[0] * a1 - A1[1] * a2, y = B1[0] * w + B1[1] * a1 + B1[2] * a2; a2 = a1; a1 = w; const v = y - A2[0] * b1 - A2[1] * b2, z = B2[0] * v + B2[1] * b1 + B2[2] * b2; b2 = b1; b1 = v; s += z * z; } E[i] += s / bl; }
  }
  const g = []; for (let i = 0; i + 4 <= nb; i++) g.push((E[i] + E[i + 1] + E[i + 2] + E[i + 3]) / 4);
  const db = p => -0.691 + 10 * Math.log10(p + 1e-12), mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
  let k = g.filter(p => db(p) > -70); if (!k.length) return -70; const r = db(mean(k)) - 10; k = k.filter(p => db(p) > r); return db(mean(k));
}

function limiter(chs, ceil = 0.89) { // retient les crêtes 5 ms à l'avance
  const n = chs[0].length, LA = 240; let g = 1; const need = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (const c of chs) m = Math.max(m, Math.abs(c[i])); need[i] = m > ceil ? ceil / m : 1; }
  const minq = []; let h = 0;
  for (let i = 0; i < n + LA; i++) {
    if (i < n) { while (minq.length > h && need[minq.at(-1)] >= need[i]) minq.pop(); minq.push(i); }
    const o = i - LA; if (o < 0) continue; while (minq[h] < o) h++;
    const t = need[minq[h]]; g = t < g ? g + (t - g) * 0.03 : g + (t - g) * 0.0004;
    for (const c of chs) c[o] = clamp(c[o] * g, -0.97, 0.97);
    if (h > 5000) { minq.splice(0, h); h = 0; }
  }
}

// --- bruitages synthétiques ---
const sfxCache = {};
export function sfx(type) {
  if (sfxCache[type]) return sfxCache[type];
  const len = { whoosh: 0.42, pop: 0.12, impact: 0.5, clic: 0.05 }[type] * SR | 0, o = new Float32Array(len); let l1 = 0, l2 = 0, s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 1073741823.5 - 1;
  for (let i = 0; i < len; i++) {
    const t = i / SR, u = i / len;
    if (type === 'whoosh') { const f = 0.02 + 0.22 * Math.sin(Math.PI * u) ** 2; l1 += f * (rnd() - l1); l2 += f * 0.25 * (l1 - l2); o[i] = (l1 - l2) * Math.sin(Math.PI * u) ** 1.6 * 1.5; }
    if (type === 'pop') o[i] = Math.sin(2 * Math.PI * (900 * t - 2600 * t * t)) * Math.exp(-t * 45) * 0.8;
    if (type === 'impact') o[i] = (Math.sin(2 * Math.PI * (48 * t + 3.2 * (1 - Math.exp(-t * 22)))) * Math.exp(-t * 8) + rnd() * Math.exp(-t * 90) * 0.3) * 0.9;
    if (type === 'clic') o[i] = rnd() * Math.exp(-t * 350) * 0.7;
  }
  return sfxCache[type] = o;
}

// --- mixage complet du montage, identique à l'écoute et à l'export ---
export async function buildMix(core, media, onStep) {
  const { P, tl } = core, total = tl.dur, a = P.audio, F = 240; // fondus de 5 ms aux coupes
  const stereo = P.clips.some(c => media.get(c.id)?.pcm?.length === 2), nCh = stereo ? 2 : 1;
  const rawLen = Math.ceil(total * P.speed * SR) + 1; let v = Array.from({ length: nCh }, () => new Float32Array(rawLen)); const runs = [];
  for (const b of tl.on) {
    const m = media.get(b.clip.id); if (!m?.pcm) continue;
    const s0 = Math.round((b.a - b.clip.off) * SR), len = Math.round((b.b - b.a) * SR), p = Math.round(b.o * P.speed * SR); runs.push({ p, m });
    for (let c = 0; c < nCh; c++) { const x = m.pcm[Math.min(c, m.pcm.length - 1)], o = v[c]; for (let i = 0; i < len; i++) { const q = s0 + i; if (q >= x.length || p + i >= rawLen) break; const f = Math.min(1, (i + 1) / F, (len - i) / F); o[p + i] = x[q] * f; } }
  }
  if (a.clean > 0 && runs.length) {
    onStep?.('Nettoyage du bruit');
    const prof = q => { let r = runs[0]; for (const u of runs) { if (u.p > q) break; r = u; } const m = r.m; return m.noise === undefined ? (m.noise = noiseProfile(m.pcm, m.lev)) : m.noise; };
    for (let c = 0; c < nCh; c++) v[c] = await denoise(v[c], prof, a.clean / 100);
  }
  if (P.speed !== 1) { onStep?.('Vitesse'); await breathe(); v = stretch(v, P.speed); }
  onStep?.('Mixage');
  const N = Math.max(SR / 10 | 0, Math.round(total * SR)), ac = new OfflineAudioContext(nCh, N, SR), buf = ac.createBuffer(nCh, N, SR);
  v.forEach((x, c) => buf.copyToChannel(x.length > N ? x.subarray(0, N) : x, c));
  const src = ac.createBufferSource(); src.buffer = buf; let node = src;
  const link = n => { node.connect(n); node = n; };
  if (a.clean > 0 || a.comp) { const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 75; link(f); }
  if (a.comp) {
    const e = ac.createBiquadFilter(); e.type = 'peaking'; e.frequency.value = 3200; e.Q.value = 0.8; e.gain.value = 2.5; link(e);
    const c = ac.createDynamicsCompressor(); c.threshold.value = -26; c.ratio.value = 3; c.knee.value = 12; c.attack.value = 0.005; c.release.value = 0.12; link(c);
  }
  node.connect(ac.destination); src.start(); const r = await ac.startRendering();
  const V = Array.from({ length: nCh }, (_, c) => r.getChannelData(c)), out = [new Float32Array(N), new Float32Array(N)];
  // la voix est ramenée à un niveau connu avant d'ajouter la musique : le réglage musique garde le même sens partout
  const both = c => c.length === 1 ? [c[0], c[0]] : c, lv = lufs(both(V)), // une voix mono sort sur deux enceintes
     has = lv > -60, gv = (has && a.norm ? Math.pow(10, clamp(-14 - lv, -24, 30) / 20) : 1) * Math.pow(10, a.voice / 20);
  for (let c = 0; c < 2; c++) { const x = V[Math.min(c, nCh - 1)], o = out[c]; for (let i = 0; i < N; i++) o[i] = x[i] * gv; }
  const mus = a.music && media.get(a.music)?.music;
  if (mus) {
    const ref = lufs(both(mus)), gm = Math.pow(10, clamp(-14 - ref, -24, 24) / 20) * Math.pow(a.musicVol / 100, 1.6), fo = Math.min(1.5 * SR, N / 3); let duck = 1, env = 0;
    for (let i = 0; i < N; i++) { const l = Math.abs(out[0][i]); env = l > env ? env + (l - env) * 0.01 : env * 0.99995; const tg = a.duck && has && env > 0.03 ? 0.32 : 1; duck += (tg - duck) * (tg < duck ? 0.0003 : 0.00004); const f = Math.min(1, i / 2400, (N - i) / fo) * gm * duck; for (let c = 0; c < 2; c++) { const x = mus[Math.min(c, mus.length - 1)]; out[c][i] += x[i % x.length] * f; } }
  }
  if (P.trans.sfx !== 'none') { const s = sfx(P.trans.sfx), g = a.sfxVol / 100 * 0.6; for (const b of tl.on) if (core.transAt(b)) { const p = Math.round(b.o * SR) - (P.trans.sfx === 'whoosh' ? s.length >> 1 : 0); for (let i = 0; i < s.length; i++) { const q = p + i; if (q >= 0 && q < N) { out[0][q] += s[i] * g; out[1][q] += s[i] * g; } } } }
  if (P.fade.in || P.fade.out) { const f = 0.4 * SR; for (const o of out) { if (P.fade.in) for (let i = 0; i < f && i < N; i++) o[i] *= i / f; if (P.fade.out) for (let i = 0; i < f && i < N; i++) o[N - 1 - i] *= i / f; } }
  if (a.norm) limiter(out); else for (const o of out) for (let i = 0; i < N; i++) o[i] = clamp(o[i], -1, 1);
  return out;
}
