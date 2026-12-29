// Sauvegarde sur l'appareil (IndexedDB) : fichiers, un montage par quête, plans réutilisables, suivi.
const open = () => new Promise((res, rej) => { let q; try { q = indexedDB.open('monteur-video', 1); } catch (e) { return rej(e); } q.onupgradeneeded = () => { q.result.createObjectStore('files'); q.result.createObjectStore('meta'); }; q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const tx = async (st, mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(st, mode), r = fn(t.objectStore(st)); t.oncomplete = () => { db.close(); res(r?.result); }; t.onerror = t.onabort = () => { db.close(); rej(t.error || new Error('Stockage indisponible')); }; }); };
export const putFile = (id, file) => tx('files', 'readwrite', s => s.put(file, id));
export const getFile = id => tx('files', 'readonly', s => s.get(id));
export const delFile = id => tx('files', 'readwrite', s => s.delete(id));
export const get = k => tx('meta', 'readonly', s => s.get(k));
export const put = (k, v) => tx('meta', 'readwrite', s => s.put(v, k));
// « dernier » = montage ouvert ; « q:12 » = montage de la quête 12 ; « q:0 » = montage hors quête
export const saveProject = P => { const v = { P: JSON.stringify(P), at: Date.now() }; return tx('meta', 'readwrite', s => { s.put(v, 'dernier'); if (P.clips.length) s.put(v, 'q:' + (P.q || 0)); }); };
export const loadProject = n => get(n === undefined ? 'dernier' : 'q:' + n);
export const dropProject = n => tx('meta', 'readwrite', s => s.delete('q:' + n));
const projects = async () => { const K = await tx('meta', 'readonly', s => s.getAllKeys()), o = {}; for (const k of K) if (String(k).startsWith('q:')) o[+k.slice(2)] = await get(k); return o; };
export const started = async () => { const o = await projects(), r = {}; for (const n in o) r[n] = o[n].at; return r; };
// efface les fichiers qu'aucun montage ni aucun plan réutilisable n'utilise
export const clean = async keep => {
  const used = new Set(keep), all = [...Object.values(await projects()), await get('dernier')]; for (const r of await get('rushs') || []) used.add(r.id);
  for (const v of all) if (v) { const P = JSON.parse(v.P); for (const c of P.clips) used.add(c.id); for (const i of P.items) if (i.media) used.add(i.media); if (P.audio?.music) used.add(P.audio.music); }
  for (const k of await tx('files', 'readonly', s => s.getAllKeys())) if (!used.has(k)) await delFile(k);
};
