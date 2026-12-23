// Режим тренування: одна вправа на весь екран. Готове йде в записи одразу,
// незавершені підходи пам'ятає пристрій, тож перерване тренування продовжується з того самого місця.
import { canLevelUp, videoUrl } from './logic.js';
import { patch } from './data.js';
import { VIDEO } from './videos.js';

const KEY = 'forma-w', REST = 75;
const box = document.getElementById('workout');
let kit, day, at = 0, now = {}, value = null, timer, lock, audio, shownVideo;
const load = () => { try { const x = JSON.parse(localStorage.getItem(KEY)); return x?.day === day ? x : {}; } catch { return {}; } };
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...now, day })); } catch {} };

// кожен пункт розминки й розтяжки теж окремий крок
export function steps(info) {
  return info.items.flatMap(i => i.kind === 'block'
    ? i.list.map(([key, name]) => ({ kind: 'tick', key, name, part: i.title, ok: !!info.done[key] }))
    : i.kind === 'own' ? { kind: 'tick', key: i.key, name: i.title, part: 'Своя вправа', ok: i.ok }
    : { kind: 'ex', key: i.key, name: i.x.name, part: i.x.title, x: i.x, log: i.log, ok: i.ok });
}
const list = () => steps(kit.dayInfo(day));
const nextOpen = (all, from) => { for (let k = 1; k <= all.length; k++) { const i = (from + k) % all.length; if (!all[i].ok) return i; } return all.length; };
// підходи дійсні, лише якщо план вправи з того часу не змінився
const partial = s => (now.key === s.key && now.level === s.x.level && now.target === s.x.target && now.reps?.length < s.x.sets ? now.reps : []);

async function awake() { try { if (box.open && !document.hidden) lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (box.open && !document.hidden) { awake(); draw(); } });
function signal() {
  navigator.vibrate?.([200, 100, 200]);
  try {
    for (const t of [0, .25]) {
      const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.value = .15;
      o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .15);
    }
  } catch {}
}

export function openWorkout(k, d) {
  kit = k; day = d; now = load(); value = null; shownVideo = null;
  const all = list(), i = all.findIndex(s => s.key === now.key && !s.ok);
  at = i >= 0 ? i : nextOpen(all, -1);
  if (now.rest && now.rest < Date.now()) delete now.rest;
  try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  build(); box.showModal(); awake(); draw();
}
box.addEventListener('close', () => { clearInterval(timer); lock?.release?.().catch(() => {}); lock = null; box.replaceChildren(); kit.render(); });
export const refresh = () => { if (box.open) draw(); };

let el;
function build() {
  const { h, div, btn } = kit;
  el = { count: h('span', { 'aria-live': 'polite' }), bar: h('i'), video: div('w-video'), body: div('w-body'), foot: div('w-foot') };
  box.replaceChildren(div('w-top', btn('w-prev', '←', () => go(at - 1), '', { 'aria-label': 'Попередня вправа' }), el.count, btn('w-skip', '→', () => go(at + 1), '', { 'aria-label': 'Пропустити, наступна вправа' }), btn('w-close', 'Вийти', () => box.close())),
    div('bar', el.bar), div('w-main', el.video, el.body), el.foot);
}
function go(i) { const n = list().length; at = Math.max(0, Math.min(n, i)); value = null; delete now.rest; keep(); draw(); }

async function save(data) {
  try { await patch(`days/${day}`, data); return true; }
  catch (e) { draw(); el.body.append(kit.h('p', { className: 'bad', role: 'alert' }, `Не збережено: ${e.message}.`)); return false; }
}
async function tickDone(s) { if (await save({ done: { [s.key]: true } })) { const all = list(); at = nextOpen(all, at); value = null; draw(); } }
async function setDone(s) {
  const reps = [...partial(s), value ?? s.x.target], { level, sets, target } = s.x;
  if (reps.length < sets) now = { key: s.key, level, target, reps, rest: Date.now() + REST * 1000 };
  else {
    if (!await save({ logs: { [s.key]: { level, sets, target, reps } } })) return;
    const all = list(); at = nextOpen(all, at);
    now = all[at]?.kind === 'ex' ? { key: all[at].key, rest: Date.now() + REST * 1000 } : {};
  }
  value = null; keep(); draw();
}

function showVideo(s) {
  const { h, btn } = kit, id = s && VIDEO[s.name], want = s ? `${s.name}|${navigator.onLine}` : '';
  if (want === shownVideo) return; // відео не перезапускається між підходами
  shownVideo = want; el.video.hidden = !s || (!id && s.part === 'Своя вправа');
  if (!s) return el.video.replaceChildren();
  // без звуку й по колу: видно рух, а музика не переривається
  el.video.replaceChildren(!navigator.onLine ? h('p', {}, 'Без інтернету відео недоступне.') : id
    ? h('iframe', { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&playsinline=1&rel=0`, title: `Відео: ${s.name}`, allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' })
    : h('a', { href: videoUrl(s.name), target: '_blank', rel: 'noopener' }, 'Знайти відео'));
}

function draw() {
  clearInterval(timer);
  const { h, div, btn } = kit, all = list(), done = all.filter(s => s.ok).length, s = all[at];
  el.count.textContent = s ? `${at + 1} з ${all.length}` : 'Підсумок';
  el.bar.style.width = `${done / all.length * 100}%`;
  box.querySelector('#w-prev').disabled = at === 0; box.querySelector('#w-skip').disabled = !s;
  showVideo(s);
  if (!s) return finish(all, done);

  const reps = s.kind === 'ex' ? partial(s) : [], head = [h('small', {}, s.part), h('h2', {}, s.name)];
  const resting = now.rest > Date.now() && now.key === s.key && !s.ok;
  if (s.kind === 'ex') head.push(div('dots', Array.from({ length: s.x.sets }, (_, i) => {
    const r = s.ok ? s.log.reps[i] : reps[i];
    return h('span', { className: r != null ? 'full' : i === reps.length ? 'cur' : '' }, r != null ? `✓ ${r}` : `Підхід ${i + 1}`);
  })));

  if (s.ok) {
    el.body.replaceChildren(...head, h('p', { className: 'good' }, '✓ Зроблено'), btn('w-redo', 'Скасувати й зробити ще раз', async () => { now = {}; keep(); if (await save(s.kind === 'ex' ? { logs: { [s.key]: null } } : { done: { [s.key]: null } })) draw(); }, 't'));
    return el.foot.replaceChildren(btn('w-do', 'Далі', () => { at = nextOpen(all, at); value = null; draw(); }, 'p'));
  }
  if (resting) {
    const num = h('div', { className: 'big w-num', role: 'timer' }), end = () => { delete now.rest; keep(); draw(); };
    const tick = () => { const left = Math.ceil((now.rest - Date.now()) / 1000); if (left > 0) return void (num.textContent = left); if (left > -3) signal(); end(); };
    el.body.replaceChildren(...head, h('p', {}, reps.length ? 'Відпочинок. Далі ще один підхід.' : 'Відпочинок. Далі ця вправа.'), num, h('small', {}, 'секунд'),
      h('div', { className: 'row', style: 'justify-content:center' }, btn('w-more', '+15 с', () => { now.rest += 15000; keep(); tick(); }), reps.length > 0 && undo(s)));
    el.foot.replaceChildren(btn('w-do', 'Почати зараз', end, 'p'));
    tick(); if (now.rest) timer = setInterval(tick, 250);
    return;
  }
  if (s.kind === 'tick') {
    el.body.replaceChildren(...head);
    return el.foot.replaceChildren(btn('w-do', 'Зробив', () => tickDone(s), 'p'));
  }
  const step = s.x.unit.startsWith('секунд') ? 5 : 1, v = value ?? s.x.target;
  const move = n => { value = Math.max(0, v + n); draw(); box.querySelector(n < 0 ? '#w-minus' : '#w-plus').focus(); };
  el.body.replaceChildren(...head, div('w-step', btn('w-minus', '−', () => move(-step), '', { 'aria-label': 'Менше' }), h('div', {}, div('big w-num', String(v)), h('small', {}, s.x.unit)), btn('w-plus', '+', () => move(step), '', { 'aria-label': 'Більше' })),
    h('p', {}, s.x.how), ...(reps.length ? [undo(s)] : []));
  el.foot.replaceChildren(btn('w-do', s.x.sets > 1 ? `Зробив підхід ${reps.length + 1} з ${s.x.sets}` : 'Зробив', () => setDone(s), 'p'));
}
const undo = s => kit.btn('w-undo', 'Скасувати підхід', () => { now.reps = partial(s).slice(0, -1); delete now.rest; keep(); value = null; draw(); }, 't');

function finish(all, done) {
  const { h, div, btn } = kit, left = all.map((s, i) => [s, i]).filter(([s]) => !s.ok), up = all.filter(s => s.kind === 'ex' && canLevelUp(s.key, kit.plan()));
  el.body.replaceChildren(h('h2', {}, left.length ? 'Майже все' : 'Тренування зроблено'), div('big w-num', `${done} з ${all.length}`),
    ...(left.length ? [h('p', {}, 'Лишилось. Торкнись, щоб повернутись:'), ...left.map(([s, i]) => btn('w-to-' + i, s.name, () => go(i)))] : [h('p', {}, 'Усе збережено. Випий води й відпочинь.')]),
    ...(up.length ? [h('p', {}, `Час на складніший рівень: ${up.map(s => s.name).join(', ')}. Кнопка «Ускладнити» є на вкладці «Сьогодні».`)] : []));
  el.foot.replaceChildren(btn('w-do', 'Готово', () => { try { localStorage.removeItem(KEY); } catch {} box.close(); }, 'p'));
}
