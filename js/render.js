// Image finale : la vidéo passe par WebGL (cadrage, zoom, couleurs, transitions), puis textes et calques en 2D.
import { clamp, RATIOS } from './core.js';

const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float; in vec2 v; out vec4 o;
uniform sampler2D T; uniform vec2 C,S,B,px; uniform float fit,bright,con,sat,temp,vig,grain,sharp,fade,mono,split,flash,black,rgb,blurX,blurZ,time,mir;
vec3 smp(vec2 q){ return texture(T, clamp(q, .001, .999)).rgb; }
vec3 img(vec2 p){ vec2 q = C + (p-.5)*S;
  if (rgb > 0.) return vec3(smp(q+vec2(rgb,0.)*S).r, smp(q).g, smp(q-vec2(rgb,0.)*S).b);
  if (blurX > 0. || blurZ > 0.) { vec3 a = vec3(0.); for (int i=0;i<14;i++){ float k = (float(i)+.5)/14.-.5; a += smp(q + vec2(k*blurX,0.)*S - (p-.5)*S*k*blurZ); } return a/14.; }
  vec3 c = smp(q);
  if (sharp > 0.) { vec3 n = (smp(q+vec2(px.x,0.))+smp(q-vec2(px.x,0.))+smp(q+vec2(0.,px.y))+smp(q-vec2(0.,px.y)))*.25; c += (c-n)*sharp*2.2; }
  return c; }
float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  vec3 c; vec2 q = C + (v-.5)*S;
  if (fit > .5 && (q.x<0.||q.x>1.||q.y<0.||q.y>1.)) {
    vec2 b = .5 + (v-.5)*B; vec3 a = vec3(0.); float w = 0.;
    for (int y=-2;y<=2;y++) for (int x=-2;x<=2;x++) { float g = exp(-float(x*x+y*y)*.35); a += textureLod(T, clamp(b+vec2(x,y)*.035*B,.01,.99), 5.).rgb*g; w += g; }
    c = a/w*.55;
  } else c = img(v);
  c *= 1. + bright*.6; c = (c-.5)*(1.+con*.7)+.5;
  c.r *= 1.+temp*.16; c.b *= 1.-temp*.18; c.g *= 1.+temp*.02;
  float l = dot(c, vec3(.2126,.7152,.0722)); c = mix(vec3(l), c, clamp(1.+sat, 0., 2.));
  c = mix(c, vec3(dot(c,vec3(.3,.59,.11))), mono);
  if (split > 0.) { float t = smoothstep(.0,1.,clamp(l,0.,1.)); c += split*mix(vec3(-.05,.015,.06), vec3(.07,.02,-.055), t); }
  c = mix(c, c*.88+.07, fade);
  vec2 d = (v-.5)*vec2(1.,1.1); c *= 1. - vig*smoothstep(.25,.95,length(d)*1.35)*.95;
  c += (hash(v*vec2(913.,717.)+time)-.5)*grain*.22;
  c = mix(c, vec3(1.), flash); c *= 1.-black;
  o = vec4(clamp(c,0.,1.),1.); }`;

export const LOOKS = {
  naturel: { nom: 'Naturel' },
  net: { nom: 'Net', bright: 0.04, contrast: 0.14, sat: 0.1, sharp: 0.45 },
  cinema: { nom: 'Cinéma', contrast: 0.16, sat: -0.08, split: 1, vig: 0.28 },
  chaud: { nom: 'Chaud', bright: 0.05, contrast: 0.05, sat: 0.08, temp: 0.45 },
  froid: { nom: 'Froid', contrast: 0.12, sat: -0.1, temp: -0.45 },
  punchy: { nom: 'Punchy', bright: 0.02, contrast: 0.2, sat: 0.16, sharp: 0.3 },
  mat: { nom: 'Mat', contrast: -0.05, sat: -0.18, fade: 1, grain: 0.18 },
  pellicule: { nom: 'Pellicule', contrast: 0.08, sat: -0.05, temp: 0.2, fade: 0.6, grain: 0.4, vig: 0.3 },
  nb: { nom: 'Noir et blanc', contrast: 0.25, mono: 1, vig: 0.2 },
};

class Layer {
  constructor() {
    this.cv = document.createElement('canvas'); const g = this.g = this.cv.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!g) return;
    const sh = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(x)); return x; };
    const p = this.p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, VS)); g.attachShader(p, sh(g.FRAGMENT_SHADER, FS)); g.linkProgram(p); g.useProgram(p);
    const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); const l = g.getAttribLocation(p, 'p'); g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 2, g.FLOAT, false, 0, 0);
    g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    this.u = {}; const n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = g.getActiveUniform(p, i); this.u[a.name] = g.getUniformLocation(p, a.name); }
  }
  get ok() { return !!this.g && !this.g.isContextLost(); }
  draw(src, W, H, U) {
    const g = this.g; if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; }
    g.viewport(0, 0, W, H); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src);
    if (U.fit) { g.generateMipmap(g.TEXTURE_2D); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); } else g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    for (const k in this.u) { const x = U[k] ?? 0; if (Array.isArray(x)) g.uniform2f(this.u[k], x[0], x[1]); else if (k !== 'T') g.uniform1f(this.u[k], x); else g.uniform1i(this.u[k], 0); }
    g.drawArrays(g.TRIANGLES, 0, 3); return this.cv;
  }
}

export function outSize(P, short) { const [a, b] = RATIOS[P.fmt.ratio], s = short || P.fmt.res, k = s / Math.min(a, b), e = x => Math.round(x * k / 2) * 2; return [e(a), e(b)]; }
const ease = x => 1 - Math.pow(1 - clamp(x, 0, 1), 3);

// « {2:00>0:00} » dans un titre : chrono qui va d'une valeur à l'autre pendant la durée du titre
const CHRONO = /\{(\d+):(\d\d)>(\d+):(\d\d)\}/;
const chrono = (s, f) => s.replace(CHRONO, (_, a, b, c, d) => { const x = a * 60 + +b, y = c * 60 + +d, t = Math.round(x + (y - x) * clamp(f * 1.02, 0, 1)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; });

export class Renderer {
  constructor() { this.layer = new Layer(); }
  get gl() { return this.layer.ok; }

  // Paramètres de la vidéo à l'instant t du montage
  camera(core, t) {
    const { P } = core, b = core.blockAtOut(t), u = {}; if (!b) return u;
    const x = t - b.o, z = P.zoom; let k = 1;
    if (b.z) k = b.z; else { if ((z.mode === 'cut' || z.mode === 'both') && b.n % 2) k += z.amt; if (z.mode === 'slow' || z.mode === 'both') k += z.amt * clamp(x / Math.max(b.d, 3), 0, 1); }
    const tr = core.transAt(b), nx = core.tl.on[core.tl.on.indexOf(b) + 1], tn = nx && core.transAt(nx), left = b.o + b.d - t;
    if (tr === 'flash') u.flash = 0.85 * (1 - ease(x / 0.22));
    if (tr === 'punch') { k *= 1 + 0.16 * (1 - ease(x / 0.28)); u.blurZ = 0.16 * (1 - ease(x / 0.2)); }
    if (tr === 'glisse') { const f = 1 - ease(x / 0.24); u.blurX = 0.5 * f; u.dx = -0.22 * f; }
    if (tn === 'glisse' && left < 0.12) { const f = (1 - left / 0.12) ** 2; u.blurX = 0.5 * f; u.dx = 0.22 * f; }
    if (tr === 'glitch' && x < 0.24) { const s = Math.floor(x * 30), r = Math.sin(s * 127.1) * 0.5 + 0.5; u.rgb = 0.022 * (1 - x / 0.24) * (0.5 + r); u.dx = (r - 0.5) * 0.05 * (1 - x / 0.24); }
    if (tr === 'noir') u.black = 1 - clamp(x / 0.25, 0, 1);
    if (tn === 'noir') u.black = Math.max(u.black || 0, 1 - clamp(left / 0.25, 0, 1));
    if (P.fade.in) u.black = Math.max(u.black || 0, 1 - clamp(t / 0.4, 0, 1));
    if (P.fade.out) u.black = Math.max(u.black || 0, 1 - clamp((core.outDur - t) / 0.4, 0, 1));
    u.k = Math.max(1, k); return u;
  }

  frame(ctx, W, H, core, t, src, clip, itemSrc) {
    const { P } = core;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
    if (src && clip) {
      const sw = clip.w, sh = clip.h, cam = this.camera(core, t), cover = P.fmt.fit === 'cover', s = (cover ? Math.max : Math.min)(W / sw, H / sh), c0 = Math.max(W / sw, H / sh);
      const S = [W / (sw * s) / cam.k, H / (sh * s) / cam.k], hold = (f, w) => w >= 1 ? 0.5 : clamp(f, w / 2, 1 - w / 2);
      const C = [hold(clip.fx ?? 0.5, S[0]) + (cam.dx || 0) * Math.min(S[0], 1), hold(clip.fy ?? 0.45, S[1])];
      this.view = { S, C };
      if (this.gl) {
        const L = LOOKS[P.look.name] || {}, A = P.look, sum = (a, b) => (a || 0) + (b || 0);
        const U = { C, S, B: [W / (sw * c0), H / (sh * c0)], px: [1 / src.width, 1 / src.height], fit: cover ? 0 : 1, bright: sum(L.bright, A.bright / 100), con: sum(L.contrast, A.contrast / 100), sat: Math.max(-1, sum(L.sat, A.sat / 100)), temp: sum(L.temp, A.temp / 100), vig: Math.min(1, sum(L.vig, A.vig / 100)), grain: sum(L.grain, A.grain / 100), sharp: sum(L.sharp, A.sharp / 100), fade: L.fade || 0, mono: L.mono || 0, split: L.split || 0, flash: cam.flash, black: cam.black, rgb: cam.rgb, blurX: cam.blurX, blurZ: cam.blurZ, time: (t * 7.13) % 1 };
        ctx.drawImage(this.layer.draw(src, W, H, U), 0, 0, W, H);
      } else { // sans WebGL : cadrage et zoom seulement
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
        ctx.drawImage(src, (0 - (C[0] - S[0] / 2)) / S[0] * W, (0 - (C[1] - S[1] / 2)) / S[1] * H, W / S[0], H / S[1]);
        if (cam.black) { ctx.globalAlpha = cam.black; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      }
    } else { ctx.fillStyle = '#111'; ctx.fillRect(0, 0, W, H); }
    this.boxes = [];
    const items = this.itemsAt(core, t);
    for (const it of items) if (it.type !== 'text') this.media(ctx, W, H, it, t, itemSrc?.get(it.id));
    if (P.cap.on) this.captions(ctx, W, H, core, t);
    for (const it of items) if (it.type === 'text') this.text(ctx, W, H, it, t);
    if (P.bar.on) { const h = Math.max(4, H * 0.006), y = P.bar.pos === 'top' ? 0 : H - h; ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, y, W, h); ctx.fillStyle = P.bar.color; ctx.fillRect(0, y, W * clamp(t / (core.outDur || 1), 0, 1), h); }
  }

  itemsAt(core, t) { return core.P.items.map(it => ({ ...it, o: core.srcToOut(it.at) })).filter(it => t >= it.o - 1e-4 && t < it.o + it.dur); }

  media(ctx, W, H, it, t, src) {
    if (!src) return; const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight, x = t - it.o; ctx.save();
    const inn = clamp(x / 0.2, 0, 1), outt = clamp((it.dur - x) / 0.2, 0, 1); if (it.anim !== 'none') ctx.globalAlpha = Math.min(inn, outt);
    if (it.mode === 'full') { let k = Math.max(W / sw, H / sh); if (it.type === 'image') k *= 1 + 0.08 * x / it.dur; ctx.drawImage(src, (W - sw * k) / 2, (H - sh * k) / 2, sw * k, sh * k); this.boxes.push({ id: it.id, x: 0, y: 0, w: W, h: H, full: 1 }); }
    else if (it.mode === 'left' || it.mode === 'right') { const X = it.mode === 'left' ? 0 : W / 2, k = Math.max(W / 2 / sw, H / sh); ctx.beginPath(); ctx.rect(X, 0, W / 2, H); ctx.clip(); ctx.drawImage(src, X + (W / 2 - sw * k) / 2, (H - sh * k) / 2, sw * k, sh * k); if (it.mode === 'right') { ctx.fillStyle = '#fff'; ctx.fillRect(X, 0, Math.max(2, W * 0.004), H); } this.boxes.push({ id: it.id, x: X, y: 0, w: W / 2, h: H, full: 1 }); }
    else { const w = W * it.size / 100, h = w * sh / sw, X = it.x * W - w / 2, Y = it.y * H - h / 2, r = Math.min(w, h) * (it.round ?? 0.06); ctx.beginPath(); ctx.roundRect(X, Y, w, h, r); ctx.clip(); ctx.drawImage(src, X, Y, w, h); this.boxes.push({ id: it.id, x: X, y: Y, w, h }); }
    ctx.restore();
  }

  text(ctx, W, H, it, t) {
    const x = t - it.o, u = Math.min(W, H * 0.7) / 100, fs = it.size * u; ctx.save(); ctx.font = `${it.weight || 800} ${fs}px "${it.font}", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const up = s => it.upper ? s.toLocaleUpperCase('fr') : s, lines = [], raw = it.text || '', ch = CHRONO.test(raw); for (const p of up(ch ? chrono(raw, x / it.dur) : raw).split('\n')) { let l = ''; for (const w of p.split(' ')) { const n = l ? l + ' ' + w : w; if (l && ctx.measureText(n).width > W * 0.84) { lines.push(l); l = w; } else l = n; } lines.push(l); }
    const lh = fs * 1.18, ws = lines.map(l => ctx.measureText(ch ? l.replace(/\d/g, '0') : l).width), bw = Math.max(...ws, 1), bh = lh * lines.length, cx = it.x * W, cy = it.y * H;
    this.boxes.push({ id: it.id, x: cx - bw / 2 - fs * 0.4, y: cy - bh / 2 - fs * 0.2, w: bw + fs * 0.8, h: bh + fs * 0.4 });
    const i = ease(x / 0.28), o = clamp((it.dur - x) / 0.18, 0, 1); ctx.translate(cx, cy);
    if (it.anim === 'pop') { const s = i < 1 ? 0.7 + 0.3 * i + 0.09 * Math.sin(i * Math.PI) : 1; ctx.scale(s, s); ctx.globalAlpha = Math.min(1, i * 2) * o; } else if (it.anim === 'slide') { ctx.translate(0, (1 - i) * fs); ctx.globalAlpha = i * o; } else if (it.anim === 'fade') ctx.globalAlpha = i * o;
    lines.forEach((l, k) => {
      const y = (k - (lines.length - 1) / 2) * lh;
      if (it.box) { ctx.fillStyle = it.boxColor; ctx.beginPath(); ctx.roundRect(-ws[k] / 2 - fs * 0.34, y - lh / 2 - (k ? 1 : 0), ws[k] + fs * 0.68, lh + 1, fs * 0.16); ctx.fill(); }
      else { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = fs * 0.22; ctx.shadowOffsetY = fs * 0.05; }
      ctx.fillStyle = it.color; ctx.fillText(l, 0, y + fs * 0.04); ctx.shadowColor = 'transparent';
      if (it.strike) { const p = ease((x - 0.3) / 0.25); if (p > 0) { ctx.fillStyle = '#ff4f3a'; ctx.fillRect(-ws[k] / 2 - fs * 0.12, y - fs * 0.02, (ws[k] + fs * 0.24) * p, fs * 0.13); } }
    }); ctx.restore();
  }

  captions(ctx, W, H, core, t) {
    const c = core.P.cap, G = core.groups; let lo = 0, hi = G.length - 1; if (!G.length || t < G[0].a) return;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (G[m].a <= t) lo = m; else hi = m - 1; } const g = G[lo]; if (t >= g.b) return;
    const u = Math.min(W, H * 0.7) / 100; let fs = c.size * u; ctx.save();
    const clean = s => { let r = c.punct ? s : s.replace(/^["«“\u00a0]+(?=.)/, '').replace(/[\u00a0"»”]+$/, '').replace(/[.,;:…]+$/, ''); return c.upper ? r.toLocaleUpperCase('fr') : r; };
    const words = g.ws.map(w => ({ ...w, s: clean(w.w) })).filter(w => w.s), maxW = W * 0.88, set = () => { ctx.font = `${c.weight} ${fs}px "${c.font}", sans-serif`; }; set();
    const long = Math.max(...words.map(w => ctx.measureText(w.s).width), 1); if (long > maxW) { fs *= maxW / long; set(); }
    const sp = ctx.measureText(' ').width * (c.active === 'box' ? 1.45 : 1.1), lines = []; let L = null;
    for (const w of words) { w.m = ctx.measureText(w.s).width; if (!L || L.w + sp + w.m > maxW) lines.push(L = { ws: [], w: -sp }); L.ws.push(w); L.w += sp + w.m; }
    const lh = fs * (c.active === 'box' || c.band ? 1.34 : 1.16), bh = lines.length * lh, cx = W / 2, cy = clamp(c.y * H, bh / 2 + H * 0.02, H - bh / 2 - H * 0.02), bw = Math.max(...lines.map(l => l.w), 1);
    this.boxes.push({ id: 'cap', x: cx - bw / 2 - fs * 0.3, y: cy - bh / 2, w: bw + fs * 0.6, h: bh }); ctx.translate(cx, cy);
    const x = t - g.a, i = ease(x / 0.16);
    if (c.anim === 'pop') { const s = i < 1 ? 0.82 + 0.18 * i + 0.07 * Math.sin(i * Math.PI) : 1; ctx.scale(s, s); } else if (c.anim === 'slide') { ctx.translate(0, (1 - i) * fs * 0.5); ctx.globalAlpha = i; } else if (c.anim === 'fade') ctx.globalAlpha = i;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    let act = -1; words.forEach((w, k) => { if (t >= w.a - 0.02) act = k; }); const cur = words[act];
    lines.forEach((l, k) => {
      let X = -l.w / 2; const base = (k - (lines.length - 1) / 2) * lh + fs * 0.35;
      if (c.band > 0) { ctx.globalAlpha *= 1; ctx.save(); ctx.globalAlpha *= c.band; ctx.fillStyle = c.bandColor; ctx.beginPath(); ctx.roundRect(X - fs * 0.35, base - fs * 0.35 - lh / 2, l.w + fs * 0.7, lh + 1, fs * 0.18); ctx.fill(); ctx.restore(); }
      for (const w of l.ws) {
        const on = w === cur, said = words.indexOf(w) <= act; if (c.reveal && !said) { X += w.m + sp; continue; }
        ctx.save();
        if (on && c.active === 'box') { ctx.fillStyle = c.hl; ctx.beginPath(); ctx.roundRect(X - fs * 0.16, base - fs * 0.88, w.m + fs * 0.32, fs * 1.14, fs * 0.17); ctx.fill(); }
        if (on && c.active === 'scale') { const s = 1 + 0.12 * ease((t - w.a) / 0.12); ctx.translate(X + w.m / 2, base - fs * 0.35); ctx.scale(s, s); ctx.translate(-X - w.m / 2, -base + fs * 0.35); }
        if (c.shadow > 0 && !(on && c.active === 'box')) { ctx.shadowColor = `rgba(0,0,0,${0.6 * c.shadow})`; ctx.shadowBlur = fs * 0.2; ctx.shadowOffsetY = fs * 0.06; }
        if (c.stroke > 0) { ctx.strokeStyle = '#000'; ctx.lineWidth = fs * 0.17 * c.stroke; ctx.strokeText(w.s, X, base); ctx.shadowColor = 'transparent'; }
        ctx.fillStyle = w.hl || (on && (c.active === 'color' || c.active === 'scale')) ? c.hl : c.color; if (on && c.active === 'box') ctx.fillStyle = lum(c.hl) > 0.55 ? '#111' : '#fff';
        ctx.fillText(w.s, X, base); ctx.restore(); X += w.m + sp;
      }
    }); ctx.restore();
  }
}
const lum = h => { const n = parseInt(h.slice(1), 16); return ((n >> 16 & 255) * 0.299 + (n >> 8 & 255) * 0.587 + (n & 255) * 0.114) / 255; };

export const CAPS = {
  impact: { nom: 'Impact', font: 'Montserrat', weight: 900, size: 7.4, color: '#ffffff', hl: '#ffd84d', upper: true, max: 3, stroke: 1, shadow: 1, band: 0, active: 'color', reveal: false, anim: 'pop', punct: false },
  boite: { nom: 'Boîte', font: 'Montserrat', weight: 800, size: 6.6, color: '#ffffff', hl: '#ff4f3a', upper: false, max: 4, stroke: 0, shadow: 1, band: 0, active: 'box', reveal: false, anim: 'none', punct: false },
  net: { nom: 'Net', font: 'Inter', weight: 700, size: 5.2, color: '#ffffff', hl: '#ffffff', upper: false, max: 7, stroke: 0, shadow: 1, band: 0, active: 'none', reveal: false, anim: 'fade', punct: true },
  bandeau: { nom: 'Bandeau', font: 'Inter', weight: 700, size: 5, color: '#ffffff', hl: '#ffd84d', upper: false, max: 6, stroke: 0, shadow: 0, band: 0.78, bandColor: '#101010', active: 'none', reveal: false, anim: 'none', punct: true },
  affiche: { nom: 'Affiche', font: 'Anton', weight: 400, size: 10.5, color: '#ffffff', hl: '#5ee6c0', upper: true, max: 2, stroke: 0.5, shadow: 1, band: 0, active: 'scale', reveal: false, anim: 'pop', punct: false },
  machine: { nom: 'Mot à mot', font: 'JetBrains Mono', weight: 700, size: 5.4, color: '#ffffff', hl: '#d0b988', upper: true, max: 5, stroke: 0, shadow: 1, band: 0.55, bandColor: '#0a0a0b', active: 'color', reveal: true, anim: 'none', punct: false },
};
