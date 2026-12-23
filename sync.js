// Синхронізація через приватний репозиторій GitHub. Усе шифрується на пристрої (AES-GCM, ключ із пароля),
// тому в репозиторій потрапляють лише нечитабельні файли.
const REPO = 'BP-SF-T/forma-data', API = `https://api.github.com/repos/${REPO}`;
export const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=Forma&contents=write&description=' + encodeURIComponent('Форма: синхронізація записів');
const enc = new TextEncoder(), dec = new TextDecoder(), ROUNDS = 600000;

const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const join = (...a) => new Uint8Array(a.flatMap(x => [...x]));
export class SyncError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } }

async function derive(password, salt) {
  const raw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// назва файлу входить у перевірку, щоб один файл не можна було підмінити іншим
async function seal(key, bytes, name) {
  const iv = rand(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
const open = async (key, u, name) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(name) }, key, u.subarray(12)));

// ключ і доступ цього пристрою
const db = new Promise((res, rej) => {
  const r = indexedDB.open('forma-sync', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function kv(mode, fn) {
  const t = (await db).transaction('kv', mode), q = fn(t.objectStore('kv'));
  return new Promise((res, rej) => { t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); });
}
let link = null; // { token, key, code }
export const connected = () => !!link;
export const linkCode = () => link?.code;
export async function restore() { link = (await kv('readonly', s => s.get('link'))) || null; return !!link; }
export async function disconnect() { link = null; await kv('readwrite', s => s.delete('link')); }

async function api(token, path, opt = {}) {
  let r;
  try {
    r = await fetch(API + path, { cache: 'no-store', ...opt, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...opt.headers } });
  } catch { throw new SyncError('offline', 'немає інтернету'); }
  if (r.status === 401) throw new SyncError('auth', 'ключ GitHub недійсний або прострочений');
  if ((r.status === 403 || r.status === 429) && (r.headers.get('x-ratelimit-remaining') === '0' || r.headers.get('retry-after'))) throw new SyncError('limit', 'GitHub просить зачекати, спробую пізніше');
  if (r.status === 403) throw new SyncError('auth', 'ключ GitHub не має дозволу «Contents: Read and write»');
  if (r.status >= 500) throw new SyncError('offline', 'GitHub тимчасово не відповідає');
  return r;
}
async function read(token, name) {
  const r = await api(token, `/contents/${name}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new SyncError('error', `GitHub: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
// sha рахуємо з прочитаних байтів: запис пройде лише якщо файл із того часу не змінився
async function blobSha(u) {
  const head = enc.encode(`blob ${u.length}\0`), all = new Uint8Array(head.length + u.length);
  all.set(head); all.set(u, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function write(token, name, bytes, sha) {
  const r = await api(token, `/contents/${name}`, { method: 'PUT', body: JSON.stringify({ message: 'sync', content: b64(bytes), ...(sha && { sha }) }) });
  if (r.ok) return true;
  if (r.status === 409 || r.status === 422) return false; // хтось записав раніше
  if (r.status === 404) throw new SyncError('auth', 'ключ GitHub не має доступу на запис до forma-data');
  throw new SyncError('error', `GitHub: ${r.status}`);
}

// перше підключення створює сховище, наступні перевіряють пароль
export async function connect(token, password, isNew) {
  const r = await api(token, '');
  if (r.status === 404) throw new SyncError('auth', 'ключ не бачить репозиторій forma-data. Вибери його в «Only select repositories»');
  if (!r.ok) throw new SyncError('error', `GitHub: ${r.status}`);
  if ((await r.json()).private !== true) throw new SyncError('error', 'репозиторій forma-data не приватний, тому нічого не відправляю');
  let raw = await read(token, 'vault.json'), salt, key;
  if (!raw) {
    if (!isNew) throw new SyncError('error', 'сховища ще немає');
    salt = rand(16); key = await derive(password, salt);
    const vault = { v: 1, rounds: ROUNDS, salt: b64(salt), check: b64(await seal(key, enc.encode('forma'), 'vault')) };
    if (!await write(token, 'vault.json', enc.encode(JSON.stringify(vault)))) raw = await read(token, 'vault.json');
  }
  if (raw) {
    const v = JSON.parse(dec.decode(raw)); salt = unb64(v.salt); key = await derive(password, salt);
    try { await open(key, unb64(v.check), 'vault'); } catch { throw new SyncError('password', 'пароль не підходить. Він має бути той самий, що й на першому пристрої'); }
  }
  // код для іншого пристрою: ключ GitHub, зашифрований тим самим паролем
  const code = b64(join(salt, await seal(key, enc.encode(token), 'link'))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  link = { token, key, code };
  await kv('readwrite', s => s.put(link, 'link'));
}
export async function connectByCode(text, password) {
  if (link) throw new SyncError('error', 'цей пристрій уже підключено');
  let u; try { u = unb64(text.trim().replace(/^.*#c=/, '').replace(/-/g, '+').replace(/_/g, '/')); if (u.length < 45) throw 0; } catch { throw new SyncError('error', 'код неповний, скопіюй його ще раз'); }
  let token; try { token = dec.decode(await open(await derive(password, u.subarray(0, 16)), u.subarray(16), 'link')); } catch { throw new SyncError('password', 'пароль не підходить до цього коду'); }
  await connect(token, password, false);
}

// читає, зливає через merge(чуже) -> спільне, пише, якщо є різниця
export async function syncState(merge) {
  const { token, key } = link;
  for (let i = 0; i < 6; i++) {
    const raw = await read(token, 'state.enc');
    let remote = {};
    if (raw) try { remote = JSON.parse(dec.decode(await open(key, raw, 'state.enc'))); } catch { throw new SyncError('password', 'не можу розшифрувати записи. Відключи цей пристрій і підключи знову з правильним паролем'); }
    const { merged, differs } = merge(remote);
    if (!differs) return;
    if (await write(token, 'state.enc', await seal(key, enc.encode(JSON.stringify(merged)), 'state.enc'), raw && await blobSha(raw))) return;
    await new Promise(r => setTimeout(r, 300 + Math.random() * 900 * (i + 1)));
  }
  throw new SyncError('offline', 'інший пристрій саме зберігає, спробую ще');
}
export async function listPhotos() {
  const r = await api(link.token, '/contents/photos');
  if (r.status === 404) return new Map();
  if (!r.ok) throw new SyncError('error', `GitHub: ${r.status}`);
  return new Map((await r.json()).map(f => [f.name.replace(/\.enc$/, ''), f.sha]));
}
export async function pushPhoto(id, url) {
  const name = `photos/${id}.enc`, data = await seal(link.key, enc.encode(url), name);
  for (let i = 0; i < 4; i++) {
    if (await write(link.token, name, data)) return;
    if ((await listPhotos()).has(id)) return;
  }
  throw new SyncError('offline', 'фото не відправилось, спробую ще');
}
export async function pullPhoto(id) {
  const name = `photos/${id}.enc`, raw = await read(link.token, name);
  return raw && dec.decode(await open(link.key, raw, name));
}
export async function dropPhoto(id, sha) { await api(link.token, `/contents/photos/${id}.enc`, { method: 'DELETE', body: JSON.stringify({ message: 'sync', sha }) }); }
