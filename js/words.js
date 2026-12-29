// Des sons aux mots : transcription locale, script collé calé sur la voix, hésitations et répétitions.
import { resample, SR } from './media.js';
import { speech } from './audio.js';
import { clamp, splitWords } from './core.js';

const BASE = new URL('../voix/', import.meta.url).href; let ok = null, worker = null;
export const hasVoiceModel = () => ok ??= fetch(BASE + 'manifest.json').then(r => r.ok ? r.json() : null).then(j => j?.total ? j : null).catch(() => null);
export const releaseVoice = () => { worker?.terminate(); worker = null; };

export async function transcribe(core, media, onStep) {
  const chunks = [];
  for (const c of core.P.clips) {
    const m = media.get(c.id); if (!m?.pcm) continue; onStep('Préparation du son', 0);
    let mono = m.pcm[0]; if (m.pcm[1]) { mono = new Float32Array(m.pcm[0].length); for (let i = 0; i < mono.length; i++) mono[i] = (m.pcm[0][i] + m.pcm[1][i]) / 2; }
    const [x] = await resample([mono], SR, 16000); let pk = 0; for (let i = 0; i < x.length; i += 3) pk = Math.max(pk, Math.abs(x[i])); if (pk > 0.001) for (let i = 0; i < x.length; i++) x[i] *= 0.7 / pk;
    // morceaux de 24 s au plus, séparés dans les blancs
    const sp = speech(m.lev, { sens: 25, min: 0.25, pad: 0.15 }), end = x.length / 16000; let a = 0;
    while (a < end - 0.2) { let b = Math.min(end, a + 24); if (b < end) { let best = 0; for (let i = 0; i + 1 < sp.length; i++) { const g = sp[i + 1][0] - sp[i][1], mid = (sp[i + 1][0] + sp[i][1]) / 2; if (mid > a + 8 && mid < a + 24 && g + (mid - a) * 0.01 > best) { best = g + (mid - a) * 0.01; b = mid; } } } if (sp.some(([p, q]) => q > a && p < b)) chunks.push({ pcm: x.slice(Math.floor(a * 16000), Math.floor(b * 16000)), t: c.off + a }); a = b; }
  }
  if (!chunks.length) return { words: [], ms: 0 };
  worker ??= new Worker(new URL('./asr-worker.js', import.meta.url));
  const r = await new Promise((res, rej) => { worker.onmessage = ({ data: d }) => { if (d.type === 'load') onStep(d.cached ? 'Chargement du modèle vocal' : 'Téléchargement du modèle vocal (une seule fois)', d.f); if (d.type === 'init') onStep('Démarrage du modèle', null); if (d.type === 'run') onStep('Écoute de ta voix', d.f); if (d.type === 'done') res(d); if (d.type === 'error') rej(new Error(d.message)); }; worker.onerror = e => rej(new Error(e.message || 'La transcription a échoué.')); worker.postMessage({ base: BASE, chunks }, chunks.map(c => c.pcm.buffer)); }).catch(e => { releaseVoice(); throw e; });
  return { words: tighten(core, media, r.words), ms: r.ms };
}

// Le modèle place chaque mot à 80 ms près : on ramène début et fin sur les passages réellement parlés.
export function tighten(core, media, W) {
  const out = []; 
  for (const c of core.P.clips) {
    const L = media.get(c.id)?.lev, ws = W.filter(w => core.clipAt(w.t0) === c).map(w => ({ ...w })); if (!L || !ws.length) { out.push(...ws); continue; }
    const R = speech(L, { sens: 38, min: 0.16, pad: 0.015 }).map(([a, b]) => [c.off + a, c.off + b]); if (!R.length) { out.push(...ws); continue; }
    // passage parlé de chaque mot, dans l'ordre : le modèle annonce parfois un mot juste avant qu'il soit dit
    let r = 0; for (const w of ws) {
      const mid = (w.t0 + w.t1) / 2; while (r + 1 < R.length && mid > R[r][1] - 0.02 && (R[r + 1][0] - mid) < Math.max(0.55, mid - R[r][1])) r++;
      while (r + 1 < R.length && w.t0 >= R[r + 1][0] - 0.12) r++; w.r = r;
    }
    ws.forEach((w, i) => { const [a, b] = R[w.r], p = ws[i - 1], first = !p || p.r !== w.r; w.t0 = first ? a : clamp(w.t0, p.t0 + 0.04, Math.max(b - 0.04, p.t0 + 0.04)); });
    ws.forEach((w, i) => { const n = ws[i + 1], b = R[w.r][1]; w.t1 = n && n.r === w.r ? n.t0 : Math.max(b, w.t0 + 0.05); });
    // plusieurs mots collés au tout début d'un passage : on les répartit
    for (let i = 0; i < ws.length;) { let j = i; while (j + 1 < ws.length && ws[j + 1].r === ws[i].r && ws[j + 1].t0 - ws[j].t0 < 0.05) j++; if (j > i) { const x = ws[i].t0, y = ws[j].t1, len = ws.slice(i, j + 1).reduce((q, w) => q + w.w.length + 1, 0); let t = x; for (let k = i; k <= j; k++) { ws[k].t0 = t; t += (y - x) * (ws[k].w.length + 1) / len; ws[k].t1 = t; } } i = j + 1; }
    // un mot trop court pour être lu emprunte un peu de temps au précédent
    for (let i = ws.length - 1; i > 0; i--) { const w = ws[i], p = ws[i - 1], need = Math.min(0.28, 0.045 * w.w.length + 0.04); if (p.r === w.r && w.t1 - w.t0 < need) { w.t0 = Math.max(p.t0 + 0.06, w.t1 - need); p.t1 = w.t0; } }
    out.push(...ws);
  }
  return out.map(({ t0, t1, w }) => ({ t0: +t0.toFixed(3), t1: +t1.toFixed(3), w }));
}

const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/[^a-z0-9]/g, '');
function sim(a, b) { if (a === b) return 1; const n = a.length, m = b.length; if (!n || !m) return 0; let d = Array.from({ length: m + 1 }, (_, j) => j); for (let i = 1; i <= n; i++) { let q = d[0]; d[0] = i; for (let j = 1; j <= m; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, q + (a[i - 1] === b[j - 1] ? 0 : 1)); q = t; } } return 1 - d[m] / Math.max(n, m); }
export const tokenize = txt => splitWords(txt).filter(w => norm(w));

// Script + mots reconnus : garde le texte du script et les temps de la voix.
export function alignScript(txt, W) {
  const S = tokenize(txt), n = S.length, m = W.length, a = S.map(norm), b = W.map(w => norm(w.w)); if (!n || !m) return null;
  const G = -0.6, D = Array.from({ length: n + 1 }, () => new Float32Array(m + 1)), B = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) { D[i][0] = i * G; B[i][0] = 1; } for (let j = 1; j <= m; j++) { D[0][j] = j * G * 0.6; B[0][j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) { const s = sim(a[i - 1], b[j - 1]), x = D[i - 1][j - 1] + (s > 0.45 ? 2 * s : -0.7), y = D[i - 1][j] + G, z = D[i][j - 1] + G; const v = Math.max(x, y, z); D[i][j] = v; B[i][j] = v === x ? 0 : v === y ? 1 : 2; }
  const at = new Int32Array(n).fill(-1), used = new Uint8Array(m); let i = n, j = m, good = 0; while (i || j) { if (i && j && B[i][j] === 0) { at[--i] = --j; used[j] = 1; if (sim(a[i], b[j]) > 0.6) good++; } else if (i && (B[i][j] === 1 || !j)) i--; else j--; }
  const out = [];
  for (let k = 0; k < n;) {
    if (at[k] >= 0) { const w = W[at[k]]; out.push({ t0: w.t0, t1: w.t1, w: S[k], k: at[k] }); k++; continue; }
    let e = k; while (e < n && at[e] < 0) e++; const p = out.at(-1), nx = e < n ? W[at[e]] : null, t0 = p ? p.t1 : nx ? nx.t0 - 0.05 : 0, t1 = nx ? nx.t0 : t0, room = t1 - t0;
    if (e - k <= 3 || room > (e - k) * 0.12) { // mots mangés par la reconnaissance : on les cale dans l'intervalle
      const c = e - k; if (room > c * 0.08) for (let q = 0; q < c; q++) out.push({ t0: t0 + room * q / c, t1: t0 + room * (q + 1) / c, w: S[k + q], k: -1 }); else if (p) { const d = (p.t1 - p.t0) / (c + 1), s0 = p.t0; p.t1 = s0 + d; for (let q = 0; q < c; q++) out.push({ t0: s0 + d * (q + 1), t1: s0 + d * (q + 2), w: S[k + q], k: p.k }); }
    } k = e; // sinon : passage du script non prononcé, ignoré
  }
  for (let q = 0; q < m;) { if (used[q]) { q++; continue; } let e = q; while (e < m && !used[e]) e++; if (e - q >= 3) for (let r = q; r < e; r++) out.push({ ...W[r], k: r }); q = e; } // phrases improvisées gardées
  out.sort((x, y) => x.t0 - y.t0); return { words: out.map(({ t0, t1, w }) => ({ t0, t1, w })), score: good / n };
}

// Script sans reconnaissance : répartit les mots sur les passages parlés (approximatif).
export function spreadScript(txt, core, media) {
  const S = tokenize(txt); if (!S.length) return [];
  const R = []; for (const c of core.P.clips) { const m = media.get(c.id); if (m?.lev) for (const [a, b] of speech(m.lev, { sens: 50, min: 0.22, pad: 0.02 })) R.push([c.off + a, c.off + b]); } if (!R.length) R.push([0, core.srcDur]);
  const syl = w => Math.max(1, (norm(w).match(/[aeiouy]+/g) || []).length) + 0.25 + (/[.?!…]$/.test(w) ? 0.35 : 0), wt = S.map(syl), tot = wt.reduce((a, b) => a + b, 0), T = R.reduce((s, [a, b]) => s + b - a, 0);
  // aligne au mieux les morceaux de phrase et les passages parlés (programmation dynamique, dans l'ordre)
  const ph = []; { let i0 = 0; S.forEach((w, i) => { if (/[.?!…,;:]["»”]*$/.test(w) || i === S.length - 1) { let x = 0; for (let k = i0; k <= i; k++) x += wt[k]; ph.push({ i0, i1: i + 1, x: x / tot * T, end: /[.?!…]["»”]*$/.test(w) }); i0 = i + 1; } }); }
  const n = ph.length, m = R.length, len = R.map(([a, b]) => b - a), gap = R.map(([, b], j) => j + 1 < m ? R[j + 1][0] - b : 0), C = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity)), Bk = Array.from({ length: n + 1 }, () => new Array(m + 1)); C[0][0] = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { if (C[i][j] === Infinity) continue;
    const go = (p, q, extra) => { let x = 0, d = 0; for (let k = 0; k < p; k++) x += ph[i + k].x; for (let k = 0; k < q; k++) d += len[j + k]; const c = C[i][j] + (d - x) ** 2 / (x + 0.25) + extra; if (c < C[i + p][j + q]) { C[i + p][j + q] = c; Bk[i + p][j + q] = [i, j]; } };
    let e = 0; for (let q = 1; q <= 8 && j + q <= m; q++) { go(1, q, e); e += 0.05 + 0.25 * Math.min(2, gap[j + q - 1]); } // un blanc au milieu d'un morceau de phrase est peu probable
    e = 0; for (let p = 1; p <= 8 && i + p <= n; p++) { if (p > 1) go(p, 1, e); e += ph[i + p - 1].end ? 0.25 : 0.03; } }
  const pieces = []; if (C[n][m] < Infinity) { let i = n, j = m; while (i || j) { const [p, q] = Bk[i][j]; pieces.unshift([ph[p].i0, ph[i - 1].i1, q, j]); i = p; j = q; } } else pieces.push([0, S.length, 0, m]);
  const out = [];
  for (const [i0, i1, j0, j1] of pieces) {
    const Q = R.slice(j0, j1), d = Q.reduce((q, [a, b]) => q + b - a, 0); let s = 0; for (let i = i0; i < i1; i++) s += wt[i];
    const real = (x, end) => { let c = 0; for (const [a, b] of Q) { const l = b - a; if (end ? x <= c + l + 1e-6 : x < c + l - 1e-6) return a + x - c; c += l; } return Q.at(-1)[1]; };
    let x = 0; for (let i = i0; i < i1; i++) { const l = d * wt[i] / (s || 1), t0 = real(x), t1 = real(x + l, true); x += l;
      const z = Q.filter(([a, b]) => b > t0 && a < t1), [a, b] = z.length > 1 ? z.reduce((p, r) => Math.min(r[1], t1) - Math.max(r[0], t0) > Math.min(p[1], t1) - Math.max(p[0], t0) ? r : p) : [t0, t1]; // un mot ne chevauche pas un blanc
      const u = Math.max(a, t0), v = Math.max(Math.min(b, t1), u + 0.05); out.push({ t0: u, t1: v, w: S[i] }); }
  }
  return out;
}

const FILL = new Set(['euh', 'heu', 'hum', 'hmm', 'hm', 'mmh', 'euhh', 'heuh']), DOUBLE = new Set(['nous', 'vous', 'tres', 'non', 'oui', 'allez', 'encore', 'go', 'plus', 'bla', 'ha']);
export function hesitations(core) { // passages à couper : « euh », et faux départs répétés
  const W = core.P.words, H = []; const n = W.map(w => norm(w.w));
  for (let i = 0; i < W.length; i++) {
    if (FILL.has(n[i])) { H.push({ a: W[i].t0, b: Math.max(W[i].t1, Math.min(W[i + 1]?.t0 ?? W[i].t1, W[i].t1 + 0.25)), txt: W[i].w, why: 'hésitation' }); continue; }
    for (let k = 4; k >= 1; k--) { if (i + 2 * k > W.length) continue; let same = true; for (let q = 0; q < k && same; q++) same = n[i + q] === n[i + k + q]; if (!same || (k === 1 && DOUBLE.has(n[i])) || W[i + k].t0 - W[i].t0 > 5 || /[.?!…]$/.test(W[i + k - 1].w) && k < 2) continue; H.push({ a: W[i].t0, b: W[i + k].t0, txt: W.slice(i, i + k).map(w => w.w).join(' '), why: 'répétition' }); i += k - 1; break; }
  }
  return H.filter(h => core.isOn((h.a + h.b) / 2));
}
