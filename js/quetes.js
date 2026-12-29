// Montage par quête : relie un script et son plan de tournage (quetes.json) à la vidéo importée.
import { uid, clamp } from './core.js';
import { tokenize } from './words.js';

export let Q = [], BLOCS = [];
export const load = () => fetch('quetes.json').then(r => r.ok ? r.json() : null).then(j => { if (j?.quetes) { Q = j.quetes; BLOCS = j.blocs; } return Q.length; }).catch(() => 0);
export const quest = n => Q.find(q => q.n === n);
export const num = n => String(n).padStart(2, '0');
export const PIL = { cons: 'Constance', ment: 'Mental', proc: 'Processus', iden: 'Identité' };
export const PH = { hook: 'Accroche', preuve: 'Preuve visuelle', transf: 'Transformation', idee: 'Idée forte', cta: 'Appel à l’action' };
export const JOUR = ['lundi', 'mercredi', 'vendredi'];
const PART = { h: 'h', c: 'c', k: 'concl', a: 'cta' };
export const dit = (q, s) => q[PART[s.k]].split('\n').slice(s.a, s.z).join('\n');
export const script = q => [q.h, q.c, q.concl, q.cta].join('\n');
export const legende = q => [q.h, q.c, q.concl, q.cta, q.tags].join('\n\n');
export const slug = q => `quete-${num(q.n)}-${q.s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/[^a-z0-9]/g, '');

// Début et fin (temps source) de chaque ligne du plan, retrouvés dans les mots de la vidéo.
export function times(q, core) {
  const W = core.P.words; if (!q || !W.length) return null;
  const tk = [], from = q.segs.map(s => { const i = tk.length; tk.push(...tokenize(dit(q, s)).map(norm)); return i; }), b = W.map(w => norm(w.w)), n = tk.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1)); // plus longue suite de mots commune
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = tk[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  if (L[0][0] < n * 0.4) return null; // la vidéo ne dit pas ce script
  const at = new Int32Array(n).fill(-1); for (let i = 0, j = 0; i < n && j < m;) if (tk[i] === b[j]) at[i++] = j++; else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  const start = from.map((i, k) => { const e = from[k + 1] ?? n; for (let x = i; x < e; x++) if (at[x] >= 0) return W[Math.max(0, at[x] - (x - i))].t0; return null; });
  let last = core.srcDur; const T = []; for (let k = start.length - 1; k >= 0; k--) { const a = start[k] ?? last; T[k] = { a: Math.min(a, last), b: last }; last = T[k].a; }
  T[0].a = Math.min(T[0].a, core.tl.on[0]?.a ?? 0);
  return T.map(({ a, b }) => ({ a, b, o0: core.srcToOut(a), o1: core.srcToOut(b) })); // o0, o1 : temps monté
}

// Pose les textes du plan au moment où la phrase est dite.
export function placeTexts(P, core, q) {
  const T = times(q, core); P.items = P.items.filter(i => i.auto !== 'texte'); if (!T) return 0; const add = [], out = core.outDur;
  q.segs.forEach((s, k) => { const d = T[k].o1 - T[k].o0; if (!s.tx || d < 0.15) return; s.tx.forEach((x, j) => { const [text, barre] = Array.isArray(x) ? x : [x, 0]; add.push({ o: T[k].o0 + d * j / s.tx.length, d: d / s.tx.length, text, barre, sg: k, hook: s.k === 'h' }); }); });
  add.forEach((x, i) => { // assez long pour être lu, sans chevaucher le suivant
    const need = clamp(0.7 + x.text.length * 0.05, 1.2, 3), fin = add[i + 1]?.o ?? out, dur = Math.min(Math.max(Math.min(x.d, x.hook ? 6 : 4), need), fin - x.o, out - x.o); if (dur < 0.25) return;
    P.items.push({ id: uid(), type: 'text', auto: 'texte', sg: x.sg, at: core.outToSrc(x.o + 1e-6), dur: +dur.toFixed(2), x: 0.5, y: 0.2, text: x.text, strike: !!x.barre, font: 'Montserrat', weight: 800, size: x.hook ? 8.4 : 7.4, color: '#111111', box: true, boxColor: '#ffffff', upper: false, anim: x.o < 0.05 ? 'none' : 'pop' });
  }); return add.length;
}

// Choisit, pour chaque ligne à illustrer, des plans dans la réserve. Tourne selon la quête pour ne pas remontrer les mêmes.
export function choose(q, rushs) {
  const R = []; q.segs.forEach((s, k) => { const c = rushs.filter(r => s.b?.includes(r.k)); if (c.length) R.push({ k, c }); }); return R;
}
export function placeRushs(P, core, q, rushs, ready) {
  const T = times(q, core); P.items = P.items.filter(i => i.auto !== 'plan'); if (!T) return 0; let n = 0, prev = null;
  choose(q, rushs).forEach(({ k, c }, i) => {
    if (P.items.some(x => x.sg === k && x.type !== 'text')) return; const o = T[k].o0, d = T[k].o1 - o; if (d < 0.5) return; const L = c.filter(r => ready.has(r.id)); if (!L.length) return;
    const cuts = Math.min(L.length, Math.max(1, Math.ceil(d / 3.2))), len = d / cuts; // une image nouvelle toutes les 3 s environ
    for (let j = 0; j < cuts; j++) {
      let r = L[(q.n + i + j) % L.length]; if (r.id === prev && L.length > 1) r = L[(q.n + i + j + 1) % L.length]; prev = r.id; const dur = Math.min(len, r.dur - 0.05, 3.8); if (dur < 0.4) continue;
      P.items.push({ id: uid(), type: 'video', auto: 'plan', sg: k, media: r.id, name: r.name, mode: 'full', at: core.outToSrc(o + j * len + 1e-6), dur: +dur.toFixed(2), in: +clamp((r.dur - dur) / 2, 0, 2).toFixed(2), x: 0.5, y: 0.4, size: 50, anim: 'none' }); n++;
    }
  }); return n;
}

// Moments où l'image change : coupes, blocs scindés, plans ajoutés.
const beats = core => { const D = core.outDur, F = core.P.items.filter(i => i.type !== 'text').map(i => { const o = core.srcToOut(i.at); return [o, o + i.dur, i.mode === 'full']; }); return [0, ...core.tl.on.map(b => b.o).filter(o => !F.some(f => f[2] && o > f[0] + 0.01 && o < f[1] - 0.01)), ...F.flatMap(f => [f[0], f[1]]), D].filter(x => x <= D).sort((a, b) => a - b); };
// Aucun plan de plus de 4 s : resserre ou élargit le cadre à un début de mot, si possible après une ponctuation.
export function rhythm(P, core, amt) {
  const W = P.words; let n = 0;
  for (let turn = 0; turn < 60; turn++) {
    const B = beats(core), i = B.findIndex((x, k) => k && x - B[k - 1] > 4.02); if (i < 0) break; const x = B[i - 1], y = B[i], mid = (x + y) / 2; let best = null;
    W.forEach((w, k) => { const o = core.srcToOut(w.t0); if (!k || o < x + 1 || o > y - 1) return; const c = Math.abs(o - mid) - (/[.?!…,;:]$/.test(W[k - 1].w) ? 0.6 : 0); if (!best || c < best.c) best = { c, t: w.t0, o }; });
    if (!best) break; const b = core.blockAtOut(best.o), k = b.z || (b.n % 2 ? 1 + amt : 1); if (!core.split(best.t)) break; const s = P.segs[core.segIndex(best.t + 1e-4)]; s.z = k > 1.02 ? 1 : 1 + amt; core.touch(true); n++;
  } return n;
}

// Contrôle avant export, d'après les règles de montage de l'utilisateur.
export function checks(q, core) {
  const P = core.P, D = core.outDur, T = times(q, core), C = [], first = P.items.find(i => i.type === 'text' && core.srcToOut(i.at) < 0.1);
  C.push([D <= 45 && D >= 15, `Durée ${Math.round(D)} s`, D > 45 ? 'au-dessus de ta limite de 45 s' : D < 15 ? 'sous tes 15 s' : D > 30 ? 'sous 45 s, au-dessus de tes 15 à 30 s habituelles' : 'dans tes 15 à 30 s']);
  const st = P.cap.on && core.groups[0]?.a < 0.4;
  C.push([!!first || st, 'Accroche écrite', first ? 'visible dès la première image' : st ? 'par les sous-titres' : 'absente au début de la vidéo']);
  C.push([P.words.length > 0 && P.cap.on, 'Sous-titres', P.words.length && P.cap.on ? 'incrustés' : 'absents']);
  const cuts = beats(core); let gap = 0, at = 0; for (let i = 1; i < cuts.length; i++) if (cuts[i] - cuts[i - 1] > gap) { gap = cuts[i] - cuts[i - 1]; at = cuts[i - 1]; }
  C.push([gap <= 4.05, `Plus long plan ${gap.toFixed(1).replace('.', ',')} s`, gap <= 4.05 ? 'une image nouvelle au moins toutes les 4 s' : 'au-delà de tes 2 à 4 s', at]);
  const need = q.segs.map((s, k) => k).filter(k => q.segs[k].ins && !P.items.some(i => i.sg === k && i.type !== 'text')); C.push([!need.length, need.length ? `${need.length} plan${need.length > 1 ? 's' : ''} à ajouter` : 'Plans de coupe', need.length ? 'voir les lignes ci-dessous' : 'tous en place']);
  return { C, T, need };
}
