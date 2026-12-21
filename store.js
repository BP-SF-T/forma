// Дані лишаються в браузері: стан у localStorage, фото в IndexedDB.
const KEY = 'forma-v1';
const empty = () => ({ over: {}, logs: {}, done: {}, custom: {}, measures: [], sweets: [], habit: [], tests: [] });

export const state = { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch { alert('Не вдалося зберегти: памʼять браузера переповнена або заблокована.'); }
}

const db = new Promise((res, rej) => {
  const r = indexedDB.open('forma', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(mode, fn) {
  const t = (await db).transaction('photos', mode);
  const req = fn(t.objectStore('photos'));
  return new Promise((res, rej) => { t.oncomplete = () => res(req.result); t.onerror = t.onabort = () => rej(t.error); });
}
export const putPhoto = p => tx('readwrite', s => s.put(p));
export const delPhoto = id => tx('readwrite', s => s.delete(id));
export const photos = async () => (await tx('readonly', s => s.getAll())).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

export async function exportAll() {
  return JSON.stringify({ app: 'forma', state, photos: await photos() });
}
export async function importAll(text) {
  const data = JSON.parse(text);
  const base = empty();
  const valid = data?.app === 'forma' && data.state && Array.isArray(data.photos)
    && Object.keys(base).every(k => data.state[k] === undefined || Array.isArray(data.state[k]) === Array.isArray(base[k]))
    && data.photos.every(p => p.id && typeof p.date === 'string' && String(p.url).startsWith('data:image/'));
  if (!valid) throw new Error('Це не файл копії цього сайту.');
  Object.assign(state, base, data.state);
  save();
  for (const p of data.photos) await putPhoto(p);
}
