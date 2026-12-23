// Записи: кожне значення має час зміни, перемагає новіше. Тому телефон і ПК зливаються без втрат.
import * as sync from './sync.js';
export const S = { days: {}, cfg: {}, measures: [], tests: [], sweets: [], habit: [], photos: [] };
const LISTS = ['measures', 'tests', 'sweets', 'habit', 'photos'];
export const status = { on: false, busy: false, at: 0, error: '', kind: '' };
const OLD = 'forma-v1', KEY = 'forma-v2';
let E = {}, urls = new Map(), notify = () => {}, dirty = false;

// ---------- злиття ----------
const newer = (a, b) => (!a ? b : !b ? a : a[1] !== b[1] ? (a[1] > b[1] ? a : b) : JSON.stringify(a[0]) >= JSON.stringify(b[0]) ? a : b);
const good = x => Array.isArray(x) && x.length === 2 && Number.isFinite(x[1]);
export function mergeAll(a, b) {
  const out = { ...a };
  for (const k in b) if (good(b[k])) out[k] = newer(out[k], b[k]);
  return out;
}
const same = (a, b) => { const x = Object.keys(a); return x.length === Object.keys(b).length && x.every(k => b[k] && a[k][1] === b[k][1] && JSON.stringify(a[k][0]) === JSON.stringify(b[k][0])); };

// ---------- старий формат ----------
const isObj = x => x && typeof x === 'object' && !Array.isArray(x), DATE = /^\d{4}-\d\d-\d\d$/;
const hash = s => { let a = 5381, b = 52711; for (const c of s) { a = a * 33 ^ c.codePointAt(0); b = b * 31 ^ c.codePointAt(0); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };
// час 1: старі записи додаються, але ніколи не перекривають новіших змін
export function fromOld(st) {
  const out = {}, put = (k, v) => { out[k] = [v, 1]; }, each = (o, f) => isObj(o) && Object.entries(o).forEach(([k, v]) => f(k, v));
  each(st.logs, (d, x) => DATE.test(d) && each(x, (id, v) => isObj(v) && Array.isArray(v.reps) && put(`logs/${d}/${id}`, v)));
  each(st.done, (d, x) => DATE.test(d) && each(x, (id, v) => v && put(`done/${d}/${id}`, true)));
  each(st.over, (id, v) => isObj(v) && put(`over/${id}`, v));
  each(st.custom, (wd, v) => Array.isArray(v) && v.length && put(`custom/${wd}`, v.map(String)));
  for (const name of LISTS.slice(0, 4)) {
    const seen = {};
    for (const x of Array.isArray(st[name]) ? st[name] : []) {
      if (!isObj(x) || !(DATE.test(x.date) || (typeof x.at === 'string' && Array.isArray(x.values)))) continue;
      const { id, ...rec } = x, h = 'old' + hash(JSON.stringify(Object.entries(rec).sort())), n = (seen[h] = (seen[h] || 0) + 1);
      put(`${name}/${/^\w+$/.test(id) ? id : n > 1 ? `${h}_${n}` : h}`, rec);
    }
  }
  return out;
}

// ---------- фото на пристрої (те саме сховище, що й раніше) ----------
const db = new Promise((res, rej) => {
  const r = indexedDB.open('forma', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function tx(mode, fn) {
  const t = (await db).transaction('photos', mode), q = fn(t.objectStore('photos'));
  return new Promise((res, rej) => { t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); });
}
const okPhoto = p => p && /^\w+$/.test(p.id) && DATE.test(p.date) && String(p.url).startsWith('data:image/');
const photoMeta = p => ({ date: p.date, view: ['left', 'right', 'back', 'side'].includes(p.view) ? p.view : 'front', ...(isObj(p.metrics) && { metrics: p.metrics }) });
const dbId = id => (/^\d+$/.test(id) ? +id : id);

// ---------- стан ----------
function derive() {
  for (const k of LISTS) S[k] = [];
  S.days = {}; S.cfg = { main: { over: {}, custom: {} } };
  for (const [k, [v]] of Object.entries(E)) {
    if (v === null) continue;
    const [kind, a, ...rest] = k.split('/'), b = rest.join('/');
    if (kind === 'logs' || kind === 'done') ((S.days[a] ||= { logs: {}, done: {} })[kind])[b] = v;
    else if (kind === 'over' || kind === 'custom') S.cfg.main[kind][a] = v;
    else if (LISTS.includes(kind)) S[kind].push({ ...v, id: a, ...(kind === 'photos' && { url: urls.get(a) }) });
  }
  for (const k of LISTS) S[k].sort((x, y) => String(x.at || x.date).localeCompare(String(y.at || y.date)) || (E[`${k}/${x.id}`][1] - E[`${k}/${y.id}`][1]));
}
const stored = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
function commit(next) {
  const all = mergeAll(mergeAll(stored(), E), next);
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { throw new Error('пам’ять браузера переповнена або заблокована'); }
  E = all; derive();
}
function put(obj) {
  const now = Date.now();
  commit(Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, [v, Math.max(now, (E[k]?.[1] || 0) + 1)]])));
  dirty = true; schedule(2500);
}
export async function patch(path, data) {
  const [root, day] = path.split('/'), out = {};
  for (const [kind, x] of Object.entries(data)) for (const [k, v] of Object.entries(x))
    out[root === 'days' ? `${kind}/${day}/${k}` : `${kind}/${k}`] = kind === 'over' ? { ...S.cfg.main.over[k], ...v } : v;
  put(out);
}
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export async function add(name, data) { put({ [`${name}/${newId()}`]: data }); }
export async function remove(name, id) { put({ [`${name}/${id}`]: null }); }
export async function addPhoto(url, data) {
  const id = newId();
  await tx('readwrite', s => s.put({ id, url, ...data })); urls.set(id, url);
  put({ [`photos/${id}`]: photoMeta(data) });
}
export async function setMetrics(p, metrics) { put({ [`photos/${p.id}`]: photoMeta({ ...p, metrics }) }); }
export async function setView(p, view) { put({ [`photos/${p.id}`]: photoMeta({ ...p, view }) }); }
export async function removePhoto(p) { put({ [`photos/${p.id}`]: null }); await tx('readwrite', s => s.delete(dbId(p.id))); urls.delete(p.id); }

// ---------- синхронізація ----------
let timer, running = false, again = false;
export function schedule(ms = 0) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }
export async function syncNow() {
  if (!sync.connected()) return;
  if (running) { again = true; return; }
  running = true; status.busy = true; clearTimeout(timer);
  let retry = 0;
  try {
    let got = false;
    await sync.syncState(remote => {
      const before = E; dirty = false;
      commit(remote);
      if (!same(before, E)) got = true;
      return { merged: E, differs: !same(E, remote) };
    });
    if (got) notify();
    await syncPhotos();
    Object.assign(status, { at: Date.now(), error: '', kind: '' });
  } catch (e) {
    dirty = true;
    Object.assign(status, { error: e.message || 'невідома помилка', kind: e.kind || 'error' });
    if (e.kind === 'offline' || e.kind === 'limit') retry = e.kind === 'limit' ? 120000 : 20000;
  }
  running = false; status.busy = false; notify();
  if (again) { again = false; schedule(500); } else if (retry) schedule(retry);
}
async function syncPhotos() {
  const live = Object.entries(E).filter(([k]) => k.startsWith('photos/')).map(([k, [v]]) => [k.slice(7), v]);
  if (!live.length) return;
  const there = await sync.listPhotos();
  for (const [id, v] of live) {
    if (v === null) {
      if (urls.has(id)) { await tx('readwrite', s => s.delete(dbId(id))); urls.delete(id); }
      if (there.has(id)) await sync.dropPhoto(id, there.get(id));
    } else if (!there.has(id) && urls.has(id)) await sync.pushPhoto(id, urls.get(id));
    else if (there.has(id) && !urls.has(id)) {
      const url = await sync.pullPhoto(id);
      if (url?.startsWith('data:image/')) { await tx('readwrite', s => s.put({ id: dbId(id), url, ...v })); urls.set(id, url); derive(); notify(); }
    }
  }
}
export const pending = () => dirty;

export async function start(changed) {
  notify = changed;
  let old = {}; try { old = JSON.parse(localStorage.getItem(OLD) || '{}'); } catch {}
  commit(fromOld(old)); // старий запис forma-v1 лишається недоторканим
  changed();
  try {
    const all = (await tx('readonly', s => s.getAll())).filter(okPhoto);
    for (const p of all) urls.set(String(p.id), p.url);
    commit(Object.fromEntries(all.map(p => [`photos/${p.id}`, [photoMeta(p), 1]])));
  } catch { status.photoError = true; }
  changed();
  try { status.on = await sync.restore(); } catch {}
  changed(); syncNow();
  addEventListener('online', () => schedule());
  addEventListener('storage', e => { if (e.key === KEY) { E = mergeAll(E, stored()); derive(); changed(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden || dirty) schedule(); });
  setInterval(() => { if (!document.hidden) syncNow(); }, 60000);
}

// ---------- копія у файл ----------
export async function importFile(text) {
  let d; try { d = JSON.parse(text); } catch {}
  if (d?.app !== 'forma' || !isObj(d.state)) throw new Error('це не файл копії «Форми»');
  const before = Object.keys(E).length, pics = (Array.isArray(d.photos) ? d.photos : []).filter(p => okPhoto(p) && !(`photos/${p.id}` in E));
  for (const p of pics) { await tx('readwrite', s => s.put(p)); urls.set(String(p.id), p.url); }
  commit({ ...fromOld(d.state), ...Object.fromEntries(pics.map(p => [`photos/${p.id}`, [photoMeta(p), 1]])) });
  dirty = true; schedule();
  return Object.keys(E).length - before;
}
export function exportText() {
  const pick = k => Object.fromEntries(Object.entries(S.days).map(([d, x]) => [d, x[k]]));
  return JSON.stringify({ app: 'forma', state: { ...S.cfg.main, logs: pick('logs'), done: pick('done'), measures: S.measures, tests: S.tests, sweets: S.sweets, habit: S.habit }, photos: S.photos.filter(p => p.url).map(p => ({ ...p, id: dbId(p.id) })) });
}
