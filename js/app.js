// Interface : panneaux, import, montage automatique, export.
import { Core, clamp, splitWords, uid, parseSRT, toSRT, defaults } from './core.js';
import { openMedia, decodeMusic, thumbs, Unsupported } from './media.js';
import { levels, speech } from './audio.js';
import { Player, Stage } from './stage.js';
import { Renderer, LOOKS, CAPS, outSize } from './render.js';
import { Timeline } from './timeline.js';
import * as WD from './words.js';
import * as DB from './store.js';
import * as QT from './quetes.js';
import { exportVideo } from './export.js';

const $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const core = new Core(), media = new Map(), player = new Player(core, media, $('view'));
const FONTS = { Montserrat: 900, Inter: 700, Anton: 400, Poppins: 800, 'Archivo Black': 400, 'Bebas Neue': 400, Oswald: 700, 'JetBrains Mono': 700, Bangers: 400, 'Playfair Display': 800 };
const nb = (x, d = 1) => x.toFixed(d).replace('.', ','), dur = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')},${Math.floor(t * 10 % 10)}`, sec = t => t >= 60 ? `${Math.floor(t / 60)} min ${Math.round(t % 60)} s` : `${nb(t)} s`;
let tab = 'cut', sel = -1, item = null, demo = false, range = null, rangeA = null, capSel = null, voice = null, downloads = null, live = false, autoCut = false, rushs = [], suivi = {}, begun = {}, qok = 0;
const tl = new Timeline($('tl'), core, media, {
  seek: (t, scrub) => { player.seek(core.srcToOut(t)); if (scrub) sel = sel; }, select: i => { sel = i; if (tab !== 'cut') setTab('cut'); else panel(); },
  edgeStart: () => { live = core.snap(); }, edge: (i, t) => { core.moveEdge(i, t); autoCut = false; core.touch(true); tl.draw(); stats(); }, edgeEnd: () => { const n = core.snap(); core.P = JSON.parse(live); live = false; core.edit(P => { Object.assign(P, JSON.parse(n)); }); },
  caption: g => { capSel = g.ws[0].i; player.seek(g.a + 0.01); setTab('cap'); setTimeout(() => $('panel').querySelector('.cl.now')?.scrollIntoView({ block: 'center' }), 50); }, item: id => pickItem(id),
});
const toast = (m, ms = 3200) => { $('toast').textContent = m; clearTimeout(toast.t); toast.t = setTimeout(() => { $('toast').textContent = ''; }, ms); };
const busy = (txt, f) => { $('busy').hidden = !txt; if (!txt) return; $('busy-t').textContent = txt; const p = $('busy-b').parentNode; p.classList.toggle('wait', f == null); $('busy-b').style.width = f == null ? '' : Math.round(f * 100) + '%'; };
const get = path => path.split('.').reduce((o, k) => o?.[k], core.P), set = (P, path, v) => { const k = path.split('.'), l = k.pop(); k.reduce((o, x) => o[x], P)[l] = v; };

// --- briques d'interface ---
const id = k => 'f-' + k.replace(/\W/g, '-');
const FMT = { pct: v => Math.round(v) + ' %', s: v => nb(+v, 2) + ' s', x: v => '×' + nb(+v, 2), n: v => v, sg: v => (v > 0 ? '+' : '') + Math.round(v), p100: v => Math.round(v * 100) + ' %', db: v => (v > 0 ? '+' : '') + v + ' dB', w: v => v + (v > 1 ? ' mots' : ' mot'), sz: v => nb(+v) };
const rng = (l, k, a, b, st, f = 'n', v = get(k)) => `<label class="f"><span>${l}</span><input type="range" id="${id(k)}" data-k="${k}" data-f="${f}" min="${a}" max="${b}" step="${st}" value="${v}"><output>${FMT[f](v)}</output></label>`;
const sw = (l, k, v = get(k)) => `<label class="sw"><input type="checkbox" id="${id(k)}" data-k="${k}" ${v ? 'checked' : ''}><span>${l}</span></label>`;
const col = (l, k, v = get(k)) => `<label class="f two"><span>${l}</span><input type="color" id="${id(k)}" data-k="${k}" value="${v}"></label>`;
const pick = (l, k, o, v = get(k)) => `<label class="f two"><span>${l}</span><select id="${id(k)}" data-k="${k}">${Object.entries(o).map(([a, b]) => `<option value="${esc(a)}" ${String(v) === a ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>`;
const opts = (k, o, v = get(k)) => `<div class="opts" role="group">${Object.entries(o).map(([a, b]) => `<button data-set="${k}" data-v="${esc(a)}" aria-pressed="${String(v) === a}">${esc(b)}</button>`).join('')}</div>`;
const btn = (l, a, c = '', x = '') => `<button data-a="${a}" class="${c}" ${x}>${l}</button>`;
const TR = { none: 'Aucune', punch: 'Coup de zoom', flash: 'Flash blanc', glisse: 'Glissé rapide', glitch: 'Glitch', noir: 'Fondu au noir' };
const TABS = { plan: 'Quêtes', cut: 'Couper', cap: 'Sous-titres', fx: 'Effets', txt: 'Textes', snd: 'Son', fmt: 'Format' };

const insec = t => esc(t).replace(/« /g, '«\u00a0').replace(/ (»|[:;?!→])/g, '\u00a0$1');
const ST = n => suivi[n] ? `Exportée le ${new Date(suivi[n].at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}` : begun[n] ? 'En montage' : 'À monter';
const reserve = q => `<h2>Mes plans réutilisables</h2><p class="note">Range ici ta session B-roll, bloc par bloc. ${q ? 'Le montage auto les place' : 'Chaque montage auto les placera'} sur les lignes prévues. Ils restent sur cet appareil.</p>
    ${QT.BLOCS.map(b => { const L = rushs.filter(r => r.k === b.k); return `<div class="it rs"><details ${L.length ? '' : 'inert'}><summary>${esc(b.t)}<span>${L.length ? `${L.length} plan${L.length > 1 ? 's' : ''}` : 'aucun'}</span></summary>${L.map(r => `<div class="it"><span>${esc(r.name)} · ${sec(r.dur)}</span><button class="ic" data-a="rushdel" data-v="${r.id}" aria-label="Supprimer ${esc(r.name)}">×</button></div>`).join('')}</details><button class="ic" data-a="rushadd" data-v="${b.k}" aria-label="Ajouter des plans : ${esc(b.t)}">+</button></div>`; }).join('')}`;

const PANEL = {
  plan() {
    const q = QT.quest(core.P.q), N = QT.Q;
    if (!q) { const nx = N.find(x => !suivi[x.n]) || N[0], nd = N.filter(x => suivi[x.n]).length;
      return `<div class="row">${btn(`${begun[nx.n] ? 'Reprendre' : 'Monter'} la quête ${QT.num(nx.n)}, ${esc(nx.s)}`, 'qopen', 'main', `data-v="${nx.n}"`)}</div><p>${nd} vidéo${nd > 1 ? 's' : ''} exportée${nd > 1 ? 's' : ''} sur ${N.length}.</p>
      ${N.map((x, i) => `${i && N[i - 1].w === x.w ? '' : `<h2>Semaine ${x.w}</h2>`}<div class="it"><button data-a="qopen" data-v="${x.n}"><b>${QT.num(x.n)}</b> ${esc(x.s)}<span class="${suivi[x.n] ? 'ok' : ''}">${ST(x.n)}</span></button></div>`).join('')}
      ${begun[0] ? `<h2>Hors quête</h2><div class="it"><button data-a="qopen" data-v="0">Montage libre<span>En montage</span></button></div>` : ''}${reserve()}`; }
    const has = core.P.clips.length, R = has ? QT.checks(q, core) : null, T = R?.T; let ph = '';
    return `<div class="row">${btn('Toutes les quêtes', 'qlist', 'ghost')}</div><h2>${QT.num(q.n)}, ${esc(q.s)}</h2><p>Semaine ${q.w}, ${QT.JOUR[q.d]}. ${QT.PIL[q.pil]}. ${ST(q.n)}.</p>
    <div class="row">${has ? btn(T ? 'Refaire le montage auto' : 'Lancer le montage auto', 'qauto', T ? '' : 'main') : btn('Importer ma vidéo', 'qimport', 'main')}${btn('Copier la légende', 'qleg', 'ghost')}${btn('Copier le script', 'qscr', 'ghost')}</div>
    <p class="note">${insec(q.m)}</p>
    ${T ? `<h2>Contrôle avant export</h2><ul class="ck">${R.C.map(([ok, l, d, at]) => `<li class="${ok ? 'ok' : ''}"><b>${l}</b> ${d}${at !== undefined && !ok ? ` <button data-a="goto" data-v="${at + 0.01}">Voir</button>` : ''}</li>`).join('')}</ul>${core.outDur > 45 ? `<p>Le script fait ${WD.tokenize(QT.script(q)).length} mots. ${core.P.speed < 1.2 ? 'Accélère un peu dans « Couper », ou retire une phrase dans le texte.' : 'Retire une phrase dans « Couper », en touchant ses mots.'}</p>` : ''}` : has ? '<p>Lance le montage auto : il cale le plan sur ta voix.</p>' : ''}
    ${q.segs.map((s, k) => { const I = core.P.items.filter(i => i.sg === k && i.type !== 'text'), t = T?.[k], head = s.ph === ph ? '' : `<h2>${QT.PH[ph = s.ph]}</h2>`, off = t && t.o1 - t.o0 < 0.1;
      return `${head}<div class="sg ${off ? 'off' : ''}"><button class="tm" ${t ? `data-a="goto" data-v="${t.o0 + 0.02}"` : 'disabled'}>${t ? dur(t.o0) : '–'}</button><div><div>${insec(s.vu)}</div><p>${esc(QT.dit(q, s).replace(/\n/g, ' '))}</p>${I.map(i => `<div class="it"><button data-a="iti" data-v="${i.id}">${esc(i.name)} · ${sec(i.dur)}</button><button class="ic" data-a="itdel" data-v="${i.id}" aria-label="Retirer ${esc(i.name)}">×</button></div>`).join('')}</div>${T && !off ? `<button class="ic ${s.ins && !I.length ? 'need' : ''}" data-a="qadd" data-v="${k}" aria-label="Ajouter un plan ici">+</button>` : ''}</div>`; }).join('')}
    ${reserve(q)}${T && QT.choose(q, rushs).length ? `<div class="row">${btn('Placer mes plans dans cette quête', 'rushgo')}</div>` : ''}
    ${has ? `<div class="row">${btn('Supprimer ce montage de l’appareil', 'qdrop', 'ghost')}</div>` : ''}`;
  },
  cut() {
    const P = core.P, S = P.segs, s = S[sel], off = S.filter(x => !x.on), H = P.words.length ? WD.hesitations(core) : [], T = P.target, D = core.outDur;
    const lost = core.srcDur - core.tl.on.reduce((n, b) => n + b.b - b.a, 0);
    return `<div class="row">${btn('Couper les blancs', 'silence', 'main')}${off.length ? btn('Tout remettre', 'keepall', 'ghost') : ''}</div>
    <p>${off.length ? `${off.length} passage${off.length > 1 ? 's' : ''} retiré${off.length > 1 ? 's' : ''}, soit ${sec(lost)} gagnées.` : 'Rien n’est coupé pour l’instant.'}</p>
    ${rng('Sensibilité', 'sil.sens', 0, 100, 1)}${rng('Blanc minimal', 'sil.min', 0.15, 1.5, 0.05, 's')}${rng('Marge gardée', 'sil.pad', 0, 0.4, 0.02, 's')}
    ${s ? `<h2>Bloc sélectionné, ${sec(s.b - s.a)}</h2><div class="row">${btn(s.on ? 'Couper ce bloc' : 'Remettre ce bloc', 'toggle', s.on ? 'main' : 'main')}${btn('Désélectionner', 'unsel', 'ghost')}</div>
    ${s.on ? `<p>Zoom de ce bloc</p><div class="opts">${[['', 'Auto'], ['1', '×1'], ['1.12', '×1,12'], ['1.25', '×1,25'], ['1.5', '×1,5'], ['2', '×2']].map(([v, l]) => `<button data-a="segz" data-v="${v}" aria-pressed="${String(s.z || '') === v}">${l}</button>`).join('')}</div>
    <label class="f two"><span>Transition d’entrée</span><select id="f-segtr" data-a="segtr">${Object.entries({ '': 'Comme le réglage général', ...TR }).map(([k, l]) => `<option value="${k}" ${(s.tr || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}`
    : '<p class="note">Touche un bloc de la timeline pour le couper, le remettre ou le zoomer. Ses poignées ajustent la coupe.</p>'}
    ${H.length ? `<h2>Hésitations et répétitions</h2><div class="opts">${H.map((h, i) => `<button data-a="hes1" data-v="${i}" aria-label="Couper ${esc(h.txt)}">« ${esc(h.txt.slice(0, 40))} » à ${dur(core.srcToOut(h.a))}</button>`).join('')}</div>${btn(`Couper ${H.length > 1 ? `les ${H.length} passages` : 'ce passage'}`, 'hesall', 'ghost')}` : ''}
    ${P.words.length ? `<h2>Couper dans le texte</h2><p class="note">Touche le premier mot, puis le dernier.</p><div class="txt" id="txt">${P.words.map((w, i) => `<span data-w="${i}" class="${core.isOn((w.t0 + w.t1) / 2) ? '' : 'off'} ${range && i >= range[0] && i <= range[1] ? 'sel' : ''}">${esc(w.w)}</span>`).join(' ')}</div>
    ${range ? `<div class="row stick">${btn('Couper ces mots', 'cutw', 'main')}${btn('Remettre', 'keepw')}${btn('Effacer la sélection', 'unw', 'ghost')}</div>` : ''}` : ''}
    <h2>Rythme et durée</h2>${rng('Vitesse', 'speed', 0.8, 1.6, 0.05, 'x')}${pick('Durée visée', 'target', { 0: 'Aucune', 15: '15 s', 30: '30 s', 45: '45 s', 60: '60 s', 90: '90 s' })}
    ${+T ? `<div class="gauge ${D > T ? 'over' : ''}"><i style="width:${Math.min(100, D / T * 100)}%"></i></div><p>${D > T ? `${sec(D - T)} de trop. À ${nb(Math.ceil(P.speed * D / T * 20) / 20, 2)} de vitesse, tu passes sous ${T} s.` : `Il reste ${sec(T - D)} sous ${T} s.`}</p>` : ''}`;
  },
  cap() {
    const P = core.P, c = P.cap, G = core.groups, has = P.words.length;
    return `<div class="row">${voice ? btn(has ? 'Transcrire à nouveau' : 'Transcrire ma voix', 'asr', has ? '' : 'main') : ''}${btn(has ? 'Corriger avec mon script' : 'Coller mon script', 'script', voice || has ? '' : 'main')}${btn('Importer un SRT', 'srt', 'ghost')}</div>
    ${voice === null ? '<p class="note">Ici, les sous-titres se calent à partir de ton script ou d’un SRT. La transcription automatique n’existe que dans la version GitHub.</p>' : ''}
    ${has ? sw('Afficher les sous-titres', 'cap.on') : ''}
    <h2>Style</h2><div class="cards">${Object.entries(CAPS).map(([k, s]) => `<button data-a="cappre" data-v="${k}" aria-pressed="${c.preset === k}"><canvas data-cap="${k}" width="240" height="180"></canvas>${s.nom}</button>`).join('')}</div>
    ${rng('Taille', 'cap.size', 3, 16, 0.2, 'sz')}${rng('Hauteur', 'cap.y', 0.05, 0.95, 0.01, 'p100')}${rng('Mots à la fois', 'cap.max', 1, 10, 1, 'w')}
    ${pick('Police', 'cap.font', Object.fromEntries(Object.keys(FONTS).map(f => [f, f])))}${col('Texte', 'cap.color')}${col('Mot actif', 'cap.hl')}
    ${pick('Mise en avant', 'cap.active', { none: 'Aucune', color: 'Couleur', box: 'Boîte', scale: 'Couleur et zoom' })}${pick('Apparition', 'cap.anim', { none: 'Directe', pop: 'Pop', slide: 'Glissée', fade: 'Fondu' })}
    ${rng('Contour', 'cap.stroke', 0, 2, 0.1, 'p100')}${rng('Fond', 'cap.band', 0, 1, 0.05, 'p100')}${sw('Majuscules', 'cap.upper')}${sw('Garder la ponctuation', 'cap.punct')}${sw('Révéler mot à mot', 'cap.reveal')}
    ${rng('Décalage général', 'cap.offset', -0.5, 0.5, 0.02, 's')}
    ${has ? `<h2>Texte et calage</h2><div class="caps">${G.map((g, i) => { const now = g.ws[0].i === capSel; return `<div class="cl ${now ? 'now' : ''}"><button data-a="goto" data-v="${g.a + 0.01}">${dur(g.a)}</button><input type="text" id="cap-${i}" data-g="${i}" value="${esc(g.ws.map(w => w.w).join(' '))}" aria-label="Sous-titre à ${dur(g.a)}"><button data-a="capopen" data-v="${g.ws[0].i}" aria-expanded="${now}" aria-label="Régler ce sous-titre">${now ? '–' : '⋯'}</button>${now ? `<div class="cl-x"><p class="note">Touche un mot pour le mettre en couleur.</p><div class="opts">${g.ws.map(w => `<button data-a="hl" data-v="${w.i}" aria-pressed="${!!w.hl}">${esc(w.w)}</button>`).join('')}</div><div class="opts">${btn('Début −0,1 s', 'ct', '', `data-v="a-" data-i="${i}"`)}${btn('Début +0,1 s', 'ct', '', `data-v="a+" data-i="${i}"`)}${btn('Fin −0,1 s', 'ct', '', `data-v="b-" data-i="${i}"`)}${btn('Fin +0,1 s', 'ct', '', `data-v="b+" data-i="${i}"`)}${g.ws.length > 1 ? btn('Diviser', 'capsplit', '', `data-i="${i}"`) : ''}${i + 1 < G.length ? btn('Fusionner avec le suivant', 'capjoin', '', `data-i="${i}"`) : ''}</div></div>` : ''}</div>`; }).join('')}</div>
    <div class="row">${btn('Enregistrer en SRT', 'srtout', 'ghost')}${btn('Copier le SRT', 'srtcopy', 'ghost')}${btn('Supprimer les sous-titres', 'capclear', 'ghost')}</div>` : ''}`;
  },
  fx() {
    return `<h2>Couleurs</h2><div class="cards">${Object.entries(LOOKS).map(([k, l]) => `<button data-set="look.name" data-v="${k}" aria-pressed="${core.P.look.name === k}"><canvas data-look="${k}" width="200" height="150"></canvas>${l.nom}</button>`).join('')}</div>
    ${rng('Luminosité', 'look.bright', -50, 50, 1, 'sg')}${rng('Contraste', 'look.contrast', -50, 50, 1, 'sg')}${rng('Saturation', 'look.sat', -100, 100, 1, 'sg')}${rng('Chaleur', 'look.temp', -100, 100, 1, 'sg')}${rng('Netteté', 'look.sharp', 0, 100, 1)}${rng('Vignettage', 'look.vig', 0, 100, 1)}${rng('Grain', 'look.grain', 0, 100, 1)}
    <h2>Zoom automatique</h2>${opts('zoom.mode', { none: 'Aucun', cut: 'À chaque coupe', slow: 'Lent', both: 'Les deux' })}${core.P.zoom.mode !== 'none' ? rng('Force du zoom', 'zoom.amt', 0.04, 0.4, 0.01, 'p100') : ''}
    <h2>Transitions</h2>${opts('trans.type', TR)}${opts('trans.where', { all: 'À chaque coupe', clips: 'Entre les vidéos' })}<p>Bruitage</p>${opts('trans.sfx', { none: 'Aucun', whoosh: 'Souffle', pop: 'Pop', impact: 'Impact', clic: 'Clic' })}
    <h2>Habillage</h2>${sw('Barre de progression', 'bar.on')}${core.P.bar.on ? col('Couleur', 'bar.color') + opts('bar.pos', { top: 'En haut', bottom: 'En bas' }) : ''}${sw('Fondu à l’ouverture', 'fade.in')}${sw('Fondu à la fin', 'fade.out')}`;
  },
  txt() {
    const I = core.P.items, it = I.find(x => x.id === item), k = it && 'items.' + I.indexOf(it) + '.';
    return `<div class="row">${btn('Ajouter un titre', 'addt', 'main')}${btn('Ajouter une image', 'addi')}${btn('Ajouter une vidéo', 'addv')}${btn('Ajouter un chrono', 'addc')}</div>
    <p class="note">L’élément arrive à la position de lecture. Glisse-le dans l’aperçu pour le placer. Une vidéo ajoutée ici passe par-dessus la tienne, sans couper ta voix.</p>
    ${I.map(x => `<div class="it"><button data-a="iti" data-v="${x.id}" aria-pressed="${x.id === item}">${esc(x.type === 'text' ? x.text.replace(/\n/g, ' ') || 'Titre vide' : x.name)} · ${dur(core.srcToOut(x.at))}</button><button class="ic" data-a="itdel" data-v="${x.id}" aria-label="Supprimer">×</button></div>`).join('')}
    ${it ? `<h2>${it.type === 'text' ? 'Titre' : it.type === 'image' ? 'Image' : 'Vidéo'}</h2>${it.type === 'text' ? `<textarea id="f-ittext" data-k="${k}text" style="min-height:76px" aria-label="Texte du titre">${esc(it.text)}</textarea>` : opts(k + 'mode', { full: 'Plein écran', left: 'Moitié gauche', right: 'Moitié droite', pip: 'Incrusté' })}${it.type === 'text' && /\{/.test(it.text) ? '<p class="note">{0:30&gt;0:00} : le chrono va de 0:30 à 0:00 pendant la durée du titre.</p>' : ''}
    <div class="row">${btn('Faire commencer ici', 'ithere')}</div>${rng('Durée', k + 'dur', 0.3, 15, 0.1, 's')}${it.type === 'video' ? rng('Départ dans la vidéo', k + 'in', 0, Math.max(0.1, (media.get(it.media)?.dur || 1) - 0.3), 0.1, 's') : ''}
    ${it.type === 'text' || it.mode === 'pip' ? rng('Taille', k + 'size', it.type === 'text' ? 3 : 10, it.type === 'text' ? 20 : 100, 0.5, 'sz') + rng('Hauteur', k + 'y', 0, 1, 0.01, 'p100') : ''}
    ${it.type === 'text' ? pick('Police', k + 'font', Object.fromEntries(Object.keys(FONTS).map(f => [f, f]))) + col('Couleur', k + 'color') + sw('Fond coloré', k + 'box') + (it.box ? col('Couleur du fond', k + 'boxColor') : '') + sw('Majuscules', k + 'upper') + sw('Texte barré', k + 'strike', it.strike) : ''}${pick('Animation', k + 'anim', it.type === 'text' ? { pop: 'Pop', slide: 'Glissée', fade: 'Fondu', none: 'Aucune' } : { fade: 'Fondu', none: 'Aucune' })}` : ''}`;
  },
  snd() {
    const a = core.P.audio, m = a.music && media.get(a.music);
    return `<h2>Ta voix</h2>${sw('Volume adapté aux réseaux (−14 LUFS)', 'audio.norm')}${sw('Voix plus présente', 'audio.comp')}${rng('Réduction du bruit', 'audio.clean', 0, 100, 5, 'pct')}${rng('Niveau de la voix', 'audio.voice', -12, 12, 1, 'db')}
    <h2>Musique</h2>${m ? `<div class="it"><button data-a="music">${esc(m.name)}</button><button class="ic" data-a="nomusic" aria-label="Retirer la musique">×</button></div>${rng('Volume', 'audio.musicVol', 0, 100, 1, 'pct')}${sw('Baisser quand je parle', 'audio.duck')}` : btn('Ajouter une musique', 'music')}
    <p class="note">Utilise une musique dont tu as les droits. Pour un son tendance, ajoute-le plutôt dans TikTok ou Instagram à la publication.</p>
    ${core.P.trans.sfx !== 'none' ? rng('Volume du bruitage', 'audio.sfxVol', 0, 100, 1, 'pct') : ''}`;
  },
  fmt() {
    const P = core.P, [W, H] = outSize(P);
    return `<h2>Cadre</h2>${opts('fmt.ratio', { '9:16': '9:16 Reels, TikTok, Shorts', '4:5': '4:5 Post', '1:1': '1:1 Carré', '16:9': '16:9 YouTube' })}${opts('fmt.fit', { cover: 'Remplir le cadre', blur: 'Entier sur fond flou' })}<p class="note">En mode « Remplir », glisse l’image dans l’aperçu pour te recentrer.</p>
    <h2>Vidéos du montage</h2>${P.clips.map((c, i) => `<div class="it"><button data-a="clipgo" data-v="${c.off}">${esc(c.name)} · ${sec(c.dur)}</button>${i ? `<button class="ic" data-a="clipup" data-v="${c.id}" aria-label="Avancer">↑</button>` : ''}${P.clips.length > 1 ? `<button class="ic" data-a="clipdel" data-v="${c.id}" aria-label="Retirer">×</button>` : ''}</div>`).join('')}<div class="row">${btn('Ajouter une vidéo à la suite', 'addclip')}${btn('Nouveau montage', 'new', 'ghost')}</div>
    <h2>Fichier exporté</h2>${opts('fmt.res', { 1080: '1080p', 720: '720p' })}${opts('fmt.fps', { 24: '24 i/s', 25: '25 i/s', 30: '30 i/s', 60: '60 i/s' })}${opts('fmt.q', { light: 'Léger', high: 'Élevé', max: 'Maximal' })}<p>${W} × ${H} pixels, environ ${Math.max(1, Math.round((W * H * P.fmt.fps * { max: 0.2, high: 0.13, light: 0.07 }[P.fmt.q] + 192000) * core.outDur / 8e6))} Mo pour ${sec(core.outDur)}.</p>
    <p class="note">Ton montage est sauvegardé sur cet appareil. Moteurs : Mediabunny (MPL 2.0), ONNX Runtime (MIT), modèle vocal NVIDIA NeMo FastConformer (CC BY 4.0). Voix de l’exemple : corpus SIWIS (CC BY 4.0).</p>`;
  },
};

function panel() {
  const p = $('panel'), y = p.scrollTop, f = document.activeElement?.closest?.('#panel') ? document.activeElement.id : null, a = document.activeElement?.selectionStart; p.innerHTML = PANEL[tab](); p.scrollTop = y;
  if (f) { const e = $(f); if (e) { e.focus({ preventScroll: true }); try { if (a != null) e.setSelectionRange(a, a); } catch { /* champ sans curseur */ } } } previews();
}
function setTab(t) { const ch = t !== tab; tab = t; $('tabs').innerHTML = Object.entries(TABS).filter(([k]) => k !== 'plan' || qok).map(([k, l]) => `<button role="tab" data-t="${k}" aria-selected="${k === t}">${l}</button>`).join(''); if (ch) $('panel').scrollTop = 0; panel(); $('tabs').querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }

// --- vignettes des styles, dessinées avec la vraie image ---
let pr = null;
async function previews() {
  const L = $('panel').querySelectorAll('canvas[data-look],canvas[data-cap]'); if (!L.length || !core.P.clips.length) return; pr ??= new Renderer(); const src = player.stage.readers.get(core.blockAtOut(player.t)?.clip.id)?.cv, clip = core.blockAtOut(player.t)?.clip; if (!src || !clip) return;
  for (const cv of L) { const look = cv.dataset.look, k = cv.dataset.cap, fake = new Core(); fake.P = { ...defaults(), clips: [{ ...clip, off: 0, dur: 9 }], segs: [{ a: 0, b: 9, on: true }], look: { ...defaults().look, name: look || core.P.look.name }, zoom: { mode: 'none', amt: 0 }, words: k ? [{ t0: 0, t1: 1, w: 'Ton' }, { t0: 1, t1: 2, w: 'texte' }, { t0: 2, t1: 3, w: 'ici' }] : [], cap: { ...core.P.cap, ...CAPS[k], size: (CAPS[k]?.size || 6) * 2.1, y: 0.62, on: !!k, offset: 0, max: Math.max(2, Math.min(3, CAPS[k]?.max || 3)) } }; pr.frame(cv.getContext('2d'), cv.width, cv.height, fake, 1.5, src, clip); }
}

function stats() {
  const D = core.outDur, S = core.srcDur, p = S ? Math.round((1 - D / S) * 100) : 0; $('clock').textContent = `${dur(player.t)} / ${dur(D)}`; $('gain').textContent = p > 0 ? `−${p} %` : '';
  $('b-undo').disabled = !core.undoS.length; $('b-redo').disabled = !core.redoS.length; $('b-export').disabled = $('b-auto').disabled = $('b-play').disabled = !core.P.clips.length;
}
let soft = false, saveT = 0;
core.on.add(() => {
  const [W, H] = outSize(core.P, 540); player.size(W, H); if (sel >= core.P.segs.length) sel = -1; tl.sel = sel; if (player.playing && player.mixVer !== player.mixKey()) player.pause();
  tl.fit(); tl.draw(); stats(); if (!player.playing) player.refresh().then(() => { if (!soft && tab === 'fx') previews(); }); fonts(); if (!soft) panel();
  if (!demo) { clearTimeout(saveT); saveT = setTimeout(() => DB.saveProject(core.P).catch(() => {}), 700); if (core.P.clips.length) begun[core.P.q || 0] = 1; }
});
player.onTime = t => { stats(); tl.time(core.outToSrc(t), player.playing); if (tab === 'cut' && player.playing) { const s = core.outToSrc(t), i = core.P.words.findIndex(w => s >= w.t0 && s < w.t1); if (i !== player.wi) { player.wi = i; $('txt')?.querySelector('.now')?.classList.remove('now'); $('txt')?.querySelector(`[data-w="${i}"]`)?.classList.add('now'); } } };
player.onState = s => { $('play-i').setAttribute('d', s === 'pause' ? 'M7 4v16l13-8z' : 'M6 4h4v16H6zM14 4h4v16h-4z'); $('b-play').setAttribute('aria-label', s === 'pause' ? 'Lire' : 'Pause'); };
const loaded = new Set();
function fonts() { const need = [[core.P.cap.weight, core.P.cap.font], ...core.P.items.filter(i => i.type === 'text').map(i => [i.weight, i.font])].filter(f => !loaded.has(f.join())); if (!need.length) return Promise.resolve(); need.forEach(f => loaded.add(f.join())); return Promise.race([Promise.all(need.map(([w, f]) => document.fonts.load(`${w} 40px "${f}"`, 'Éàçoe'))), new Promise(r => setTimeout(r, 5000))]).then(() => { if (!player.playing) player.refresh(); }).catch(() => {}); }

// --- coupes automatiques ---
function keeps() { const K = [], P = core.P; for (const c of P.clips) { const m = media.get(c.id); if (!m?.lev) { K.push([c.off, c.off + c.dur]); continue; } const ws = P.words.filter(w => !w.est && !w.srt && w.t1 > c.off && w.t0 < c.off + c.dur).map(w => ({ t0: w.t0 - c.off, t1: w.t1 - c.off })); for (const [a, b] of speech(m.lev, P.sil, ws)) K.push([c.off + a, Math.min(c.off + b, c.off + c.dur)]); } return K; }
function cutSilence(P) { const K = keeps(); if (!K.length) return false; core.setKeeps(K); autoCut = true; sel = -1; void P; return true; }

// --- import ---
async function addClips(files, fresh) {
  if (!files.length) return; player.pause(); const add = [];
  for (const [i, f] of files.entries()) {
    const n = files.length > 1 ? ` (${i + 1}/${files.length})` : ''; busy(`Lecture de ta vidéo${n}`);
    try { const m = await openMedia(f, { onProgress: p => busy(`Analyse du son${n}`, p) }); m.lev = m.pcm ? levels(m.pcm) : null; const k = uid(); add.push([k, m, f]); } catch (e) { console.warn(e); busy(); toast(e instanceof Unsupported ? e.message : `« ${f.name} » n’a pas pu être lu.`, 9000); }
  }
  busy(); if (!add.length) return; if (fresh || demo) { const q = core.P.q; reset(); core.P.q = q; demo = false; }
  core.edit(P => { for (const [k, m, f] of add) { media.set(k, m); P.clips.push({ id: k, name: f.name || 'Vidéo', dur: m.dur, w: m.w, h: m.h, off: core.srcDur, fx: 0.5, fy: 0.45 }); const c = P.clips.at(-1); P.segs.push({ a: c.off, b: c.off + c.dur, on: true }); } if (P.clips.length === add.length) P.fmt.ratio = add[0][1].w > add[0][1].h && !P.q ? '16:9' : '9:16'; });
  $('intro').hidden = true; tl.fit(true); player.seek(0); for (const [k, m, f] of add) { DB.putFile(k, f).catch(() => { toast('Pas assez de place pour sauvegarder la vidéo ici : exporte avant de fermer la page.', 6000); }); strip(m); if (!m.pcm) toast('Cette vidéo n’a pas de son : la coupe des blancs ne s’y appliquera pas.', 6000); }
  if (core.srcDur > 900) toast('Vidéo longue : au-delà de 15 minutes, la mémoire d’un téléphone peut manquer.', 7000); setTab(core.P.q ? 'plan' : 'cut'); setTimeout(() => DB.clean(media.keys()).catch(() => {}), 4000); if (add.some(a => a[1].pcm)) autoSheet();
}
function reset() { player.reset(); for (const m of media.values()) m.input?.dispose?.(); media.clear(); core.P = defaults(); core.undoS = []; core.redoS = []; sel = -1; item = null; range = null; capSel = null; autoCut = false; tl.pps = 0; core.touch(true); }
const strip = m => thumbs(m, clamp(Math.ceil(m.dur / 1.5), 6, 60), 68).then(t => { m.th = t; tl.draw(); }).catch(() => {});
async function addMedia(file, type) {
  const k = uid(); busy('Lecture du fichier');
  try {
    if (type === 'image') { const img = await createImageBitmap(file); media.set(k, { img, name: file.name }); } else if (type === 'video') { const m = await openMedia(file, { audio: false }); m.name = file.name; media.set(k, m); } else media.set(k, { music: await decodeMusic(file), name: file.name });
    DB.putFile(k, file).catch(() => {}); return k;
  } catch (e) { console.warn(e); toast(e instanceof Unsupported ? e.message : 'Ce fichier n’a pas pu être lu.', 6000); return null; } finally { busy(); }
}
const ask = (accept, multiple) => new Promise(r => { const f = $('f-any'); f.accept = accept; f.multiple = !!multiple; f.value = ''; f.onchange = () => r([...f.files]); f.click(); });

// --- fenêtres ---
const dlg = html => { $('dlg-in').innerHTML = html; if (!$('dlg').open) $('dlg').showModal(); };
const STYLES = {
  dynamique: { nom: 'Dynamique', txt: 'Zoom à chaque coupe, gros sous-titres, couleurs vives.', cap: 'impact', look: 'punchy', zoom: ['cut', 0.12], trans: ['none', 'none'], bar: true },
  sobre: { nom: 'Sobre', txt: 'Sous-titres discrets, zoom lent, image naturelle.', cap: 'net', look: 'naturel', zoom: ['slow', 0.07], trans: ['none', 'none'], bar: false },
  affiche: { nom: 'Percutant', txt: 'Deux mots à la fois, coup de zoom et souffle aux coupes.', cap: 'affiche', look: 'net', zoom: ['cut', 0.16], trans: ['punch', 'whoosh'], bar: true },
  cinema: { nom: 'Cinéma', txt: 'Mot à mot, teinte de film, zoom lent.', cap: 'machine', look: 'cinema', zoom: ['slow', 0.09], trans: ['none', 'none'], bar: false },
};
let style = 'dynamique';
function autoSheet() {
  const q = QT.quest(core.P.q); if (q) return questSheet(q);
  dlg(`<h2>Montage auto</h2><p>Un premier montage complet, que tu retouches ensuite. Tout s’annule d’un geste.</p><div class="opts" style="display:grid">${Object.entries(STYLES).map(([k, s]) => `<button data-d="style" data-v="${k}" aria-pressed="${style === k}" style="text-align:left;min-height:58px"><span style="display:block;font-weight:700">${s.nom}</span><span style="font-weight:400">${s.txt}</span></button>`).join('')}</div>
  <label class="sw"><input type="checkbox" id="au-cut" checked>Couper les blancs</label>${voice ? `<label class="sw"><input type="checkbox" id="au-asr" ${core.P.words.length ? '' : 'checked'}>Transcrire ma voix${WDcached() ? '' : ' (télécharge 175 Mo la première fois)'}</label><label class="sw"><input type="checkbox" id="au-hes" checked>Couper les « euh » et les répétitions</label>` : core.P.words.length ? '' : `<textarea id="au-txt" rows="3" style="min-height:84px" placeholder="Colle ton script pour avoir les sous-titres (facultatif)" aria-label="Script, facultatif"></textarea>`}<label class="sw"><input type="checkbox" id="au-snd" checked>Équilibrer le son</label>
  <div class="row"><button data-d="go" class="main">Lancer le montage</button><button data-d="close" class="ghost">Plus tard</button></div>`);
}
const WDcached = () => { try { return localStorage.getItem('voix') === '1'; } catch { return false; } };
async function transcribe() {
  try { const { words, ms } = await WD.transcribe(core, media, busy); void ms; try { localStorage.setItem('voix', '1'); } catch { /* facultatif */ } return words; } catch (e) { console.warn(e); toast(e.message || 'La transcription a échoué.', 8000); return null; } finally { busy(); }
}
async function runAuto() {
  const o = { cut: $('au-cut').checked, asr: $('au-asr')?.checked, hes: $('au-hes')?.checked, snd: $('au-snd').checked, txt: $('au-txt')?.value || '', tx: $('au-tx')?.checked, pl: $('au-pl')?.checked, v45: $('au-45')?.checked }, s = STYLES[style], q = QT.quest(core.P.q); let nt = 0, np = 0; $('dlg').close(); player.pause(); let words = null; if (o.asr) { words = await transcribe(); if (words && q && o.txt) { const r = WD.alignScript(o.txt, words); if (r && r.score >= 0.35) words = r.words; else toast('Ce que tu dis ne correspond pas au script : je garde la transcription.', 6000); } } else if (WD.tokenize(o.txt).length) words = WD.spreadScript(o.txt, core, media).map(x => ({ ...x, est: 1 })); const ready = o.pl ? await loadRushs(q) : null;
  core.edit(P => {
    if (words) { P.words = words; P.cap.on = true; } Object.assign(P.cap, CAPS[s.cap], { preset: s.cap }); delete P.cap.nom; P.look = { ...defaults().look, name: s.look }; P.zoom = { mode: s.zoom[0], amt: s.zoom[1] }; P.trans = { type: s.trans[0], sfx: s.trans[1], where: 'all' }; P.bar.on = s.bar; if (o.snd) Object.assign(P.audio, { norm: true, comp: true });
    core.touch(true); if (o.cut) cutSilence(P); core.touch(true); if (o.hes) { for (const h of WD.hesitations(core)) { core.setRange(h.a, h.b, false); core.touch(true); } }
    if (q) { if (o.v45) { P.speed = 1; core.touch(true); if (core.outDur > 45) P.speed = Math.min(1.2, Math.ceil(core.outDur / 45 * 20) / 20); core.touch(true); } if (o.tx) nt = QT.placeTexts(P, core, q); if (ready) np = QT.placeRushs(P, core, q, rushs, ready); if (o.cut && s.zoom[0] === 'cut') QT.rhythm(P, core, s.zoom[1]); }
  }); player.seek(0); const n = core.P.segs.filter(x => !x.on).length; toast(n ? `Montage prêt : ${sec(core.srcDur)} → ${sec(core.outDur)}${core.P.speed !== 1 ? `, vitesse ×${nb(core.P.speed, 2)}` : ''}.${nt ? ` ${nt} textes posés` : ''}${np ? `, ${np} plans placés` : ''}${nt ? '.' : ''}` : 'Montage prêt.', q ? 6000 : 3200); if (!core.P.words.length) setTab('cap'); else if (q) setTab('plan');
}
function questSheet(q) {
  const dispo = QT.choose(q, rushs).length;
  dlg(`<h2>Quête ${QT.num(q.n)}, ${esc(q.s)}</h2><p>Le montage suit ton plan de tournage. Tout s’annule d’un geste.</p><div class="opts">${Object.entries(STYLES).map(([k, s]) => `<button data-d="style" data-v="${k}" aria-pressed="${style === k}">${s.nom}</button>`).join('')}</div><p class="note">${STYLES[style].txt}</p>
  <label class="sw"><input type="checkbox" id="au-cut" checked>Couper les blancs</label>${voice ? `<label class="sw"><input type="checkbox" id="au-asr" checked>Écouter ma voix pour caler les mots${WDcached() ? '' : ' (télécharge 175 Mo la première fois)'}</label><label class="sw"><input type="checkbox" id="au-hes" checked>Couper les « euh » et les répétitions</label>` : ''}<label class="sw"><input type="checkbox" id="au-tx" checked>Poser les textes prévus à l’écran</label>${dispo ? `<label class="sw"><input type="checkbox" id="au-pl" checked>Placer mes plans réutilisables (${dispo} ligne${dispo > 1 ? 's' : ''})</label>` : ''}<label class="sw"><input type="checkbox" id="au-45" checked>Accélérer si besoin pour tenir sous 45 s (×1,2 au plus)</label><label class="sw"><input type="checkbox" id="au-snd" checked>Équilibrer le son</label>
  <p>Texte des sous-titres. Corrige-le si tu as parlé autrement.</p><textarea id="au-txt" rows="4" aria-label="Texte dit dans la vidéo">${esc(QT.script(q))}</textarea>
  <div class="row stick"><button data-d="go" class="main">Lancer le montage</button><button data-d="close" class="ghost">Plus tard</button></div>`);
}
async function loadRushs(q) {
  const ready = new Set(), L = new Map(QT.choose(q, rushs).flatMap(x => x.c).map(r => [r.id, r])); let i = 0;
  for (const r of L.values()) { busy('Ouverture de tes plans', i++ / L.size); try { if (!media.has(r.id)) { const f = await DB.getFile(r.id); if (!f) continue; const m = await openMedia(f, { audio: false }); m.name = r.name; media.set(r.id, m); } ready.add(r.id); } catch (e) { console.warn(e); } } busy(); return ready;
}
function scriptSheet() { const has = core.P.words.length; dlg(`<h2>${has ? 'Corriger avec mon script' : 'Coller mon script'}</h2><p>${has ? 'Ton texte remplace les mots mal compris. Le calage sur ta voix est conservé, et les phrases improvisées restent.' : 'Les mots sont répartis sur tes passages parlés. C’est une estimation : ajuste ensuite les sous-titres qui glissent.'}</p><textarea id="script" placeholder="Colle ici le texte que tu dis dans la vidéo" aria-label="Script"></textarea><div class="row"><button data-d="script" class="main">Caler le texte</button><button data-d="close" class="ghost">Annuler</button></div>`); }
function applyScript(txt) {
  if (!WD.tokenize(txt).length) return toast('Colle d’abord ton texte.'); const real = core.P.words.length && core.P.words.some(w => !w.est);
  if (real) { const r = WD.alignScript(txt, core.P.words); if (!r || r.score < 0.35) return toast('Ce texte ne ressemble pas à ce qui est dit dans la vidéo. Rien n’a été changé.', 6000); core.edit(P => { P.words = r.words; }); toast('Texte corrigé avec ton script.'); } else { const w = WD.spreadScript(txt, core, media).map(x => ({ ...x, est: 1 })); core.edit(P => { P.words = w; P.cap.on = true; }); toast('Sous-titres calés. Vérifie-les à la lecture.'); } $('dlg').close();
}
let ctl = null, last = null;
async function doExport() {
  player.pause(); ctl = new AbortController(); dlg(`<h2 id="ex-t">Export en cours</h2><p id="ex-p">Préparation</p><div class="prog" style="width:100%"><i id="ex-b"></i></div><p class="note">Garde cette page ouverte et l’écran allumé.</p><div class="row"><button data-d="cancel" class="ghost">Annuler</button></div>`); WD.releaseVoice(); player.stage.close(); await fonts(); const [W, H] = outSize(core.P), stage = new Stage(core, media, W, H);
  try {
    last = await exportVideo({ core, media, stage, signal: ctl.signal, onProgress: (f, s, left) => { if (!$('ex-b')) return; $('ex-b').style.width = f * 100 + '%'; $('ex-p').textContent = s === 'Images' ? `${Math.round(f * 100)} %${left ? `, encore ${sec(left)} environ` : ''}` : s; } });
    const url = URL.createObjectURL(last.blob), share = canShare(); if (last.url) URL.revokeObjectURL(last.url); last.url = url; if (core.P.q) { suivi[core.P.q] = { at: Date.now(), dur: core.outDur }; DB.put('suivi', suivi).catch(() => {}); if (tab === 'plan') panel(); }
    dlg(`<h2>Ta vidéo est prête</h2><video controls playsinline src="${url}"></video><p>${last.W} × ${last.H}, ${last.fps} images/s, ${nb(last.blob.size / 1e6)} Mo, exportée en ${sec(last.secs)}.${last.codec !== 'avc' || last.audio !== 'aac' ? ' Ce navigateur a utilisé un format moins courant : certains réseaux peuvent le refuser.' : ''}</p><div class="row">${share ? '<button data-d="share" class="main">Enregistrer ou partager</button>' : ''}<button data-d="save" class="${share ? '' : 'main'}">Télécharger le MP4</button>${core.P.q ? '<button data-d="leg">Copier la légende</button>' : ''}<button data-d="close" class="ghost">Fermer</button></div>`);
  } catch (e) { if (e.name === 'AbortError') { $('dlg').close(); toast('Export annulé.'); } else { console.error(e); dlg(`<h2>L’export n’a pas abouti</h2><p>${esc(e.message || e)}</p><p>Essaie en 720p dans l’onglet Format, ou ferme d’autres onglets pour libérer de la mémoire.</p><div class="row"><button data-d="close" class="main">Fermer</button></div>`); } } finally { ctl = null; player.refresh(); }
}
const fname = () => core.P.q ? `${QT.slug(QT.quest(core.P.q))}.mp4` : `montage-${new Date().toLocaleDateString('fr-CA')}.mp4`, fileOf = () => new File([last.blob], fname(), { type: 'video/mp4' });
function canShare() { if (downloads) return false; try { return matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [fileOf()] }); } catch { return false; } }
async function save(filename, data) {
  if (downloads) { try { await downloads.save({ filename, data }); toast('Fichier enregistré.'); } catch (e) { if (e.code !== 'declined') toast(e.code === 'host_unavailable' ? 'Cette app ne peut pas enregistrer de fichier. Ouvre la page dans un navigateur.' : 'L’enregistrement n’a pas abouti. Réessaie.', 7000); } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function pickItem(k) { item = k; tl.selItem = k; const it = core.P.items.find(x => x.id === k); if (it) { const o = core.srcToOut(it.at); if (player.t < o || player.t > o + it.dur) player.seek(o + Math.min(0.4, it.dur / 2)); } setTab('txt'); tl.draw(); }
const here = () => core.outToSrc(player.t);
function addItem(o) { const k = uid(); core.edit(P => { P.items.push({ id: k, at: here(), dur: 3, x: 0.5, y: 0.2, size: 8, anim: 'fade', ...o }); }); pickItem(k); player.seek(player.t + 0.3); }

// --- actions des boutons ---
const ACT = {
  silence: () => { if (!core.P.clips.some(c => media.get(c.id)?.lev)) return toast('Cette vidéo n’a pas de son à analyser.'); const b = core.outDur; if (core.edit(cutSilence)) toast(core.outDur < b - 0.05 ? `${sec(b - core.outDur)} de blancs retirées.` : 'Coupes à jour avec ces réglages.'); else { core.undo(); toast('Aucune voix détectée. Baisse la sensibilité.'); } player.seek(0); },
  keepall: () => { core.edit(() => core.resetSegs()); autoCut = false; sel = -1; }, unsel: () => { sel = -1; tl.sel = -1; tl.draw(); panel(); },
  toggle: () => { const i = sel, s = core.P.segs[i]; if (!s) return; autoCut = false; const t = s.a; core.edit(P => { P.segs[i].on = !s.on; core.tidy(); }); sel = tl.sel = core.segIndex(t + 0.01); tl.draw(); panel(); player.seek(core.srcToOut(t)); },
  segz: v => core.edit(P => { P.segs[sel].z = v ? +v : undefined; }), segtr: v => core.edit(P => { P.segs[sel].tr = v || undefined; }),
  hes1: v => { const h = WD.hesitations(core)[+v]; autoCut = false; core.edit(() => core.setRange(h.a, h.b, false)); }, hesall: () => { autoCut = false; core.edit(() => { for (const h of WD.hesitations(core)) { core.setRange(h.a, h.b, false); core.touch(true); } }); },
  cutw: () => words(false), keepw: () => words(true), unw: () => { range = null; panel(); },
  asr: async () => { player.pause(); const w = await transcribe(); if (w) { core.edit(P => { P.words = w; P.cap.on = true; }); toast(w.length ? `${w.length} mots transcrits.` : 'Aucune parole reconnue.'); } }, script: scriptSheet,
  srt: async () => { const [f] = await ask('.srt,.vtt,.txt,text/plain'); if (!f) return; const L = parseSRT(await f.text()); if (!L.length) return toast('Ce fichier ne contient pas de sous-titres SRT.'); core.edit(P => { P.cap.on = true; P.words = L.flatMap(({ a, b, text }) => { const p = splitWords(text), n = p.reduce((s, w) => s + w.length + 1, 0); let t = core.outToSrc(a); const e = Math.max(core.outToSrc(b), t + 0.1), d = e - t; return p.map((w, i) => { const x = d * (w.length + 1) / n, o = { t0: t, t1: t + x, w, br: i ? -1 : 1, srt: 1 }; t += x; return o; }); }).sort((x, y) => x.t0 - y.t0); }); toast(`${L.length} sous-titres importés.`); },
  srtout: () => save(downloads ? 'sous-titres.txt' : 'sous-titres.srt', toSRT(core.groups)), srtcopy: () => navigator.clipboard.writeText(toSRT(core.groups)).then(() => toast('SRT copié.'), () => toast('La copie a été refusée par le navigateur.')), capclear: () => core.edit(P => { P.words = []; }),
  cappre: v => core.edit(P => { Object.assign(P.cap, CAPS[v], { preset: v }); delete P.cap.nom; }), goto: v => player.seek(+v), capopen: v => { capSel = capSel === +v ? null : +v; const g = core.groups.find(g => g.ws[0].i === capSel); if (g) player.seek(g.a + 0.01); panel(); },
  hl: v => core.edit(P => { P.words[+v].hl = P.words[+v].hl ? 0 : 1; }),
  ct: (v, e) => core.edit(P => { const g = core.groups[+e.dataset.i]; core.freezeGroup(g); const W = P.words, a = g.ws[0].i, b = g.ws.at(-1).i, d = (v[1] === '+' ? 0.1 : -0.1) * P.speed; if (v[0] === 'a') { W[a].t0 = clamp(W[a].t0 + d, a ? W[a - 1].t0 + 0.05 : 0, W[a].t1 - 0.05); if (a && W[a - 1].t1 > W[a].t0) W[a - 1].t1 = W[a].t0; } else { W[b].t1 = Math.max(W[b].t0 + 0.05, W[b].t1 + d); if (W[b + 1] && W[b + 1].t0 < W[b].t1) W[b + 1].t0 = Math.min(W[b].t1, W[b + 1].t1 - 0.05); } }, 'ct' + v + e.dataset.i),
  capsplit: (v, e) => core.edit(P => { const g = core.groups[+e.dataset.i]; core.freezeGroup(g); P.words[g.ws[Math.ceil(g.ws.length / 2)].i].br = 1; }), capjoin: (v, e) => core.edit(P => { const G = core.groups, i = +e.dataset.i, n = G[i + 1]; core.freezeGroup(n); core.freezeGroup(G[i]); P.words[n.ws[0].i].br = -1; }),
  qopen: v => openQ(+v), qlist: () => { player.pause(); listing(); }, qauto: () => autoSheet(), qimport: () => { fresh = false; $('f-video').click(); },
  qleg: () => copy(QT.legende(QT.quest(core.P.q)), 'Légende copiée, avec tes hashtags.'), qscr: () => copy(QT.script(QT.quest(core.P.q)), 'Script copié.'),
  qdrop: () => dlg('<h2>Supprimer ce montage ?</h2><p>La vidéo importée et les réglages de cette quête seront effacés de cet appareil. Ta vidéo d’origine et le MP4 exporté ne sont pas touchés.</p><div class="row"><button data-d="dropgo" class="main">Supprimer</button><button data-d="close" class="ghost">Annuler</button></div>'),
  qadd: async v => {
    const k = +v, T = QT.times(QT.quest(core.P.q), core); if (!T) return; const F = await ask('video/*,image/*,.mkv', true); if (!F.length) return; const add = [], d = (T[k].o1 - T[k].o0) / F.length;
    for (const f of F) { const type = f.type.startsWith('image') ? 'image' : 'video', id = await addMedia(f, type); if (id) add.push({ type, media: id, name: f.name }); }
    if (!add.length) return; core.edit(P => { P.items = P.items.filter(i => !(i.auto === 'plan' && i.sg === k)); add.forEach((x, j) => P.items.push({ id: uid(), sg: k, mode: 'full', at: core.outToSrc(T[k].o0 + d * j + 1e-6), dur: +Math.max(0.3, Math.min(d, x.type === 'video' ? media.get(x.media).dur - 0.05 : 99)).toFixed(2), in: 0, x: 0.5, y: 0.4, size: 50, anim: 'none', ...x })); }); player.seek(T[k].o0 + 0.05);
  },
  rushadd: async k => {
    const F = await ask('video/*,.mkv', true); let n = 0; for (const [i, f] of F.entries()) { busy(`Ajout des plans (${i + 1}/${F.length})`, i / F.length); try { const m = await openMedia(f, { audio: false }), id = 'r' + uid(); await DB.putFile(id, f); rushs.push({ id, k, name: f.name, dur: +m.dur.toFixed(2) }); m.input?.dispose?.(); n++; } catch (e) { console.warn(e); toast(e instanceof Unsupported ? e.message : `« ${f.name} » n’a pas pu être ajouté.`, 6000); } }
    busy(); if (n) { await DB.put('rushs', rushs).catch(() => toast('Pas assez de place pour garder ces plans.')); toast(`${n} plan${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''}.`); } panel();
  },
  rushdel: async v => { const used = core.P.items.some(i => i.media === v); rushs = rushs.filter(r => r.id !== v); await DB.put('rushs', rushs).catch(() => {}); if (!used) DB.clean(media.keys()).catch(() => {}); panel(); },
  rushgo: async () => { const q = QT.quest(core.P.q), ready = await loadRushs(q); let n = 0; core.edit(P => { n = QT.placeRushs(P, core, q, rushs, ready); }); toast(n ? `${n} plan${n > 1 ? 's' : ''} placé${n > 1 ? 's' : ''}.` : 'Aucune ligne libre pour tes plans.'); },
  addc: () => addItem({ type: 'text', text: '{0:30>0:00}', font: 'JetBrains Mono', weight: 700, color: '#ffffff', box: true, boxColor: '#111111', upper: false, anim: 'pop', size: 11, dur: 3 }),
  addt: () => addItem({ type: 'text', text: 'Ton accroche ici', font: 'Montserrat', weight: 800, color: '#111111', box: true, boxColor: '#ffffff', upper: false, anim: 'pop', size: 7 }),
  addi: async () => { const [f] = await ask('image/*'); if (!f) return; const k = await addMedia(f, 'image'); if (k) addItem({ type: 'image', media: k, name: f.name, mode: 'full', size: 50, y: 0.4 }); }, addv: async () => { const [f] = await ask('video/*,.mkv'); if (!f) return; const k = await addMedia(f, 'video'); if (k) addItem({ type: 'video', media: k, name: f.name, mode: 'full', size: 50, y: 0.4, in: 0, dur: Math.min(3, media.get(k).dur) }); },
  iti: v => pickItem(v), itdel: v => { core.edit(P => { P.items = P.items.filter(x => x.id !== v); }); if (item === v) item = null; panel(); }, ithere: () => core.edit(P => { P.items.find(x => x.id === item).at = here(); }),
  music: async () => { const [f] = await ask('audio/*,.mp3,.m4a,.wav,.aac'); if (!f) return; const k = await addMedia(f, 'audio'); if (k) core.edit(P => { P.audio.music = k; }); }, nomusic: () => core.edit(P => { P.audio.music = null; }),
  addclip: () => { fresh = false; $('f-video').click(); }, new: () => dlg('<h2>Nouveau montage ?</h2><p>Le montage en cours et sa sauvegarde sur cet appareil seront remplacés dès que tu auras choisi une vidéo.</p><div class="row"><button data-d="newgo" class="main">Choisir une vidéo</button><button data-d="close" class="ghost">Annuler</button></div>'),
  clipgo: v => player.seek(core.srcToOut(+v)), clipup: v => { const o = core.P.clips.map(c => c.id), i = o.indexOf(v); [o[i - 1], o[i]] = [o[i], o[i - 1]]; core.edit(() => core.relayout(o)); }, clipdel: v => core.edit(() => core.relayout(core.P.clips.map(c => c.id).filter(c => c !== v))),
};
function words(on) { const W = core.P.words, a = W[range[0]], b = W[range[1]], p = W[range[0] - 1], n = W[range[1] + 1]; autoCut = false; const t0 = p && a.t0 - p.t1 < 0.06 ? a.t0 : a.t0 - 0.04, t1 = n && n.t0 - b.t1 < 0.06 ? n.t0 : b.t1 + 0.04; range = null; core.edit(() => core.setRange(Math.max(0, t0), Math.min(core.srcDur, t1), on)); player.seek(core.srcToOut(t0)); }
const D = { style: v => { style = v; autoSheet(); }, go: runAuto, close: () => $('dlg').close(), script: () => applyScript($('script').value), cancel: () => ctl?.abort(), leg: () => ACT.qleg(), dropgo: async () => { const n = core.P.q; $('dlg').close(); clearTimeout(saveT); reset(); core.P.q = n; await DB.dropProject(n).catch(() => {}); delete begun[n]; blank(); clearTimeout(saveT); await DB.saveProject(core.P).catch(() => {}); DB.clean([]).catch(() => {}); toast('Montage supprimé de cet appareil.'); }, save: () => save(fname(), last.blob), share: () => navigator.share({ files: [fileOf()] }).catch(e => { if (e.name !== 'AbortError') toast('Le partage a été refusé. Utilise « Télécharger ».'); }), newgo: () => { $('dlg').close(); fresh = true; $('f-video').click(); } };
let fresh = false;
const copy = (t, m) => navigator.clipboard.writeText(t).then(() => toast(m), () => toast('La copie a été refusée par le navigateur.'));
const keepOpen = async () => { player.pause(); clearTimeout(saveT); if (!demo && core.P.clips.length) await DB.saveProject(core.P).catch(() => {}); };
function blank() { const q = QT.quest(core.P.q); $('intro').hidden = false; $('intro-t').textContent = q ? `Quête ${QT.num(q.n)}, ${q.s}` : 'Aucune vidéo'; core.touch(); }
async function openQ(n) { // chaque quête garde son propre montage
  await keepOpen(); let ok = false; try { const s = await DB.loadProject(n); if (s) ok = await openProject(JSON.parse(s.P)); } catch (e) { console.warn(e); } busy();
  if (!ok) { reset(); demo = false; core.P.q = n; blank(); } setTab('plan'); $('panel').scrollTop = 0; tl.fit(true); player.seek(0); if (location.hash.startsWith('#quete-') || n) try { history.replaceState(null, '', n ? `#quete-${n}` : location.pathname + location.search); } catch { /* adresse figée */ }
}
async function listing() { // retour à la liste : le montage ouvert est rangé, puis l'aperçu se vide
  await keepOpen(); reset(); demo = false; core.P.q = 0; blank(); $('intro-t').textContent = 'Choisis une quête'; setTab('plan'); $('panel').scrollTop = 0; try { history.replaceState(null, '', location.pathname + location.search); } catch { /* adresse figée */ }
}

$('panel').addEventListener('click', e => { const w = e.target.closest('[data-w]'); if (w) { const i = +w.dataset.w; if (rangeA === null || !range || range[0] !== range[1]) { rangeA = i; range = [i, i]; player.seek(core.srcToOut(core.P.words[i].t0) + 0.01); } else { range = [Math.min(rangeA, i), Math.max(rangeA, i)]; rangeA = null; } return panel(); } const s = e.target.closest('[data-set]'); if (s) { const k = s.dataset.set, v = s.dataset.v; core.edit(P => set(P, k, typeof get(k) === 'number' ? +v : v)); return; } const b = e.target.closest('button[data-a]'); if (b) ACT[b.dataset.a](b.dataset.v, b); });
$('panel').addEventListener('input', e => { const t = e.target, k = t.dataset.k; if (!k || t.tagName === 'SELECT' || t.type === 'checkbox') return; const v = t.type === 'range' ? +t.value : t.value; soft = true; core.edit(P => { set(P, k, v); if (k.startsWith('sil.') && autoCut) { core.touch(true); cutSilence(P); } }, k); soft = false; if (t.type === 'range') t.nextElementSibling.textContent = FMT[t.dataset.f](v); });
$('panel').addEventListener('change', e => { const t = e.target, k = t.dataset.k; if (t.dataset.g) { const g = core.groups[+t.dataset.g]; if (g && t.value.trim() !== g.ws.map(w => w.w).join(' ')) core.edit(() => core.setGroupText(g, t.value)); return; } if (t.dataset.a === 'segtr') return ACT.segtr(t.value); if (!k) return; if (t.type === 'checkbox') core.edit(P => set(P, k, t.checked)); else if (t.tagName === 'SELECT') core.edit(P => { set(P, k, typeof get(k) === 'number' ? +t.value : t.value); if (/font$/.test(k)) set(P, k.replace(/font$/, 'weight'), FONTS[t.value]); }); else panel(); });
$('panel').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.g) { e.preventDefault(); e.target.blur(); } });
$('tabs').addEventListener('click', e => { const t = e.target.dataset.t; if (t) setTab(t); });
$('dlg').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (b) D[b.dataset.d](b.dataset.v); }); $('dlg').addEventListener('cancel', e => { if (ctl) { e.preventDefault(); ctl.abort(); } });
$('dlg').addEventListener('close', () => { $('dlg-in').innerHTML = ''; });
$('b-undo').onclick = () => core.undo(); $('b-redo').onclick = () => core.redo(); $('b-auto').onclick = () => autoSheet(); $('b-export').onclick = doExport; $('b-play').onclick = () => player.playing ? player.pause() : player.play().catch(e => { console.warn(e); player.playing = false; player.onState('pause'); toast('La lecture n’a pas pu démarrer.'); });
$('b-split').onclick = () => { autoCut = false; const t = here(); if (core.edit(() => core.split(t))) { sel = tl.sel = core.segIndex(t + 0.005); if (tab !== 'cut') setTab('cut'); else panel(); tl.draw(); } else { core.undoS.pop(); toast('Trop près d’une coupe existante.'); } };
$('b-in').onclick = () => tl.zoom(1.6); $('b-out').onclick = () => tl.zoom(1 / 1.6); $('b-import').onclick = () => { fresh = demo; $('f-video').click(); }; $('f-video').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addClips(f, fresh); };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); const f = [...e.dataTransfer.files].filter(f => f.type.startsWith('video') || /\.(mkv|mov|mp4|webm)$/i.test(f.name)); if (f.length) addClips(f, demo); });
addEventListener('keydown', e => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range' || $('dlg').open) return; const c = e.ctrlKey || e.metaKey; if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('b-play').click(); } else if (c && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? core.redo() : core.undo(); } else if (c && e.key.toLowerCase() === 'y') { e.preventDefault(); core.redo(); } else if (!c && e.key.toLowerCase() === 's') $('b-split').click(); else if ((e.key === 'Delete' || e.key === 'Backspace') && sel >= 0) ACT.toggle(); else if (e.key.startsWith('Arrow') && e.target.type !== 'range' && /Left|Right/.test(e.key)) { e.preventDefault(); player.seek(player.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30)); } });

// --- gestes dans l'aperçu : toucher = lecture, glisser = déplacer un texte ou recadrer ---
{ const v = $('view'); let d = null; const pos = e => { const r = v.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  v.addEventListener('pointerdown', e => { if (!core.P.clips.length) return; v.setPointerCapture(e.pointerId); const [x, y] = pos(e), B = [...player.stage.r.boxes || []].reverse(), m = 0.012, b = B.find(b => !b.full && x > b.x / v.width - m && x < (b.x + b.w) / v.width + m && y > b.y / v.height - m && y < (b.y + b.h) / v.height + m), c = core.blockAtOut(player.t)?.clip, it = b && core.P.items.find(i => i.id === b.id); d = { x, y, b, it: it && { ...it }, c: c && { ...c }, cy: core.P.cap.y, S: player.stage.r.view?.S, key: 'drag' + Math.random() }; });
  v.addEventListener('pointermove', e => { if (!d) return; const [x, y] = pos(e), dx = x - d.x, dy = y - d.y; if (!d.on && Math.hypot(dx * v.clientWidth, dy * v.clientHeight) < 7) return; d.on = true; player.pause(); soft = true; const near = q => Math.abs(q - 0.5) < 0.02 ? 0.5 : q;
    if (d.b?.id === 'cap') core.edit(P => { P.cap.y = clamp(d.cy + dy, 0.04, 0.96); }, d.key); else if (d.it) core.edit(P => { const i = P.items.find(i => i.id === d.it.id); i.x = near(clamp(d.it.x + dx, 0, 1)); i.y = clamp(d.it.y + dy, 0, 1); }, d.key); else if (d.c && d.S) core.edit(P => { const c = P.clips.find(c => c.id === d.c.id), h = (f, w) => clamp(f, Math.min(0.5, w / 2), Math.max(0.5, 1 - w / 2)); c.fx = h(h(d.c.fx, d.S[0]) - dx * d.S[0], d.S[0]); c.fy = h(h(d.c.fy, d.S[1]) - dy * d.S[1], d.S[1]); }, d.key); soft = false; });
  v.addEventListener('pointerup', () => { if (d && !d.on) { if (d.it) pickItem(d.it.id); else $('b-play').click(); } else if (d?.on) panel(); d = null; }); v.addEventListener('pointercancel', () => { d = null; }); }
document.addEventListener('visibilitychange', () => { if (document.hidden) player.pause(); });

// --- démarrage : dernier montage, sinon l'exemple ---
async function restore() {
  rushs = await DB.get('rushs') || []; suivi = await DB.get('suivi') || {}; begun = await DB.started();
  const h = /^#quete-(\d+)$/.exec(location.hash), s = h && QT.quest(+h[1]) ? await DB.loadProject(+h[1]) || { P: JSON.stringify({ q: +h[1], clips: [] }) } : await DB.loadProject(); if (!s) return false; const P = JSON.parse(s.P);
  if (!P.clips?.length) { if (!P.q || !QT.quest(P.q)) return false; core.P.q = P.q; blank(); return true; } const ok = await openProject(P); if (ok) DB.clean(media.keys()).catch(() => {}); return ok;
}
async function openProject(P) {
  if (!P.clips?.length) return false; reset(); busy('Ouverture de ton montage');
  for (const c of P.clips) { const f = await DB.getFile(c.id); if (!f) return false; const m = await openMedia(f); m.lev = m.pcm ? levels(m.pcm) : null; media.set(c.id, m); strip(m); }
  for (const i of [...P.items]) if (i.media && !media.has(i.media)) { const f = await DB.getFile(i.media); try { if (i.type === 'image') media.set(i.media, { img: await createImageBitmap(f), name: i.name }); else { const m = await openMedia(f, { audio: false }); m.name = i.name; media.set(i.media, m); } } catch { P.items = P.items.filter(x => x !== i); } }
  if (P.audio?.music) { try { const f = await DB.getFile(P.audio.music); media.set(P.audio.music, { music: await decodeMusic(f), name: f.name || 'Musique' }); } catch { P.audio.music = null; } }
  demo = false; core.load(P); $('intro').hidden = true; return true;
}
async function example() {
  const [b, j] = await Promise.all([fetch('demo/exemple.mp4').then(r => r.blob()), fetch('demo/exemple.json').then(r => r.json())]); const m = await openMedia(new File([b], 'exemple.mp4', { type: 'video/mp4' })); m.lev = levels(m.pcm); if (core.P.clips.length) return; demo = true; media.set('demo', m); core.load(j); strip(m);
}
(async () => {
  stats(); setTab('cut'); try { downloads = window.claude?.use ? await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 4000))]) : null; } catch { downloads = null; } if (window.claude?.use && !downloads) window.claude.use('downloads').then(d => { downloads = d; }).catch(() => {});
})();
(async () => {
  qok = await QT.load(); let ok = false; try { ok = await restore(); } catch (e) { console.warn(e); } if (!ok) { media.clear(); try { busy('Chargement de l’exemple'); await example(); } catch (e) { console.warn(e); $('intro-t').textContent = e instanceof Unsupported ? e.message : 'Choisis une vidéo pour commencer'; } } busy(); await player.seek(ok ? 0 : 0.9); tl.fit(true); tl.draw(); if (qok) setTab('plan'); voice = await WD.hasVoiceModel(); panel();
})();
addEventListener('hashchange', () => { const h = /^#quete-(\d+)$/.exec(location.hash); if (h && QT.quest(+h[1]) && +h[1] !== core.P.q) openQ(+h[1]); });
window.monteur = { QT, DB, openQ, core, media, player, tl, addClips, ACT, exportVideo, Stage, WD, get last() { return last; } };
