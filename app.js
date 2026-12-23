import { START, WEEKS, DAYS, WARMUP, STRETCH, iso, parse, weekOf, exercise, canLevelUp, videoUrl } from './logic.js';
import { S, status, start, patch, add, remove, addPhoto, setMetrics, setView, removePhoto, importFile, exportText, syncNow, pending as unsent } from './data.js';
import { connect, connectByCode, disconnect, connected, linkCode, TOKEN_URL } from './sync.js';
import { analyzePhoto, analyzeVideo, JOINTS } from './analyze.js';
import { VIDEO } from './videos.js';
import qrcode from './qr.js';
import { openWorkout, refresh, steps } from './workout.js';

const app = document.getElementById('app'), nav = document.getElementById('nav'), toastBox = document.getElementById('toast');
const today = () => iso(new Date());
// стан екрана; чернетки полів переживають оновлення з іншого пристрою
let ui = { tab: 'today', day: today() < START ? START : today(), open: {}, drafts: {} };

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v != null) k in el ? (el[k] = v) : el.setAttribute(k, v);
  el.append(...kids.flat(3).filter(x => x != null && x !== false));
  return el;
}
const div = (c, ...k) => h('div', { className: c }, ...k);
const btn = (id, text, onclick, cls = '', more = {}) => h('button', { type: 'button', id, className: cls, onclick, ...more }, text);
const input = (id, label, props = {}) => {
  const el = h('input', { id, type: 'text', inputMode: 'decimal', autocomplete: 'off', ...props });
  if (id in ui.drafts) el.value = ui.drafts[id];
  el.addEventListener('input', () => { ui.drafts[id] = el.value; });
  return h('label', { className: 'f' }, label, el);
};
const select = (id, label, options, value) => {
  const el = h('select', { id }, options.map(([v, t]) => h('option', { value: v }, t)));
  el.value = ui.drafts[id] ?? value ?? options[0][0];
  el.addEventListener('change', () => { ui.drafts[id] = el.value; });
  return h('label', { className: 'f' }, label, el);
};
const val = id => document.getElementById(id).value.trim();
const clear = (...ids) => ids.forEach(i => delete ui.drafts[i]);
const toNum = s => (s === '' ? null : Number(s.replace(',', '.')));
const show = n => String(+(+n).toFixed(1)).replace('.', ',');
const date = (s, o = { day: 'numeric', month: 'short' }) => parse(s).toLocaleDateString('uk-UA', o);
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? b : c);

let toastTimer;
function toast(text, action, fn) {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(div('', h('span', {}, text), action && btn('toast-act', action, () => { toastBox.replaceChildren(); fn(); })));
  toastTimer = setTimeout(() => toastBox.replaceChildren(), 6000);
}
async function act(promise, ok) {
  try { await promise; if (ok) toast(ok); render(); return true; }
  catch (e) { toast(`Не збережено: ${e.message}.`); render(); return false; }
}
// видалення лише з другого дотику
function del(id, fn) {
  const b = btn(id, 'Видалити', () => {
    if (b.dataset.sure) return fn();
    b.dataset.sure = 1; b.textContent = 'Точно видалити?';
    setTimeout(() => { delete b.dataset.sure; b.textContent = 'Видалити'; }, 4000);
  }, 't');
  return b;
}

// ---------- що зроблено ----------
const plan = () => ({ over: {}, custom: {}, ...S.cfg.main, logs: Object.fromEntries(Object.entries(S.days).map(([d, x]) => [d, x.logs || {}])) });
const FOOD = [['protein', 'Білок у кожен прийом їжі'], ['nodrinks', 'Без солодких напоїв'], ['breaks', 'Вставав кожні 45–60 хв']];
function dayInfo(d) {
  const p = plan(), rec = S.days[d] || {}, done = rec.done || {}, logs = rec.logs || {}, wd = parse(d).getDay(), tr = d < START || weekOf(d) > WEEKS ? null : DAYS[wd];
  const items = [];
  const block = (key, title, list, video) => items.push({ kind: 'block', key, title, list, video, ok: list.every(([k]) => done[k]) });
  if (tr) {
    block('warm', 'Розминка', WARMUP.map((t, i) => ['w' + i, t]), true);
    for (const id of tr[1]) items.push({ kind: 'ex', key: id, x: exercise(id, p, Math.max(1, weekOf(d))), log: logs[id], ok: !!logs[id] });
    for (const t of p.custom[wd] || []) items.push({ kind: 'own', key: 'c' + t, title: t, ok: !!done['c' + t] });
    block('stretch', 'Розтяжка', tr[2].flatMap(k => STRETCH[k].map((t, i) => [k + i, t])), true);
  }
  const ex = items.filter(i => i.kind === 'ex'), n = ex.filter(i => i.ok).length;
  const state = !tr ? 'rest' : n === ex.length ? 'full' : n ? 'part' : d < today() ? 'miss' : 'wait';
  return { d, title: tr?.[0], items, done, state };
}
const setDone = (d, obj) => act(patch(`days/${d}`, { done: obj }));

// ---------- показники ----------
const METRICS = [
  ['weight', 'Вага', 'кг', -1, 'measures'], ['waist', 'Талія', 'см', -1, 'measures'], ['arm', 'Рука', 'см', 1, 'measures'],
  ['push', 'Віджимання', 'разів', 1, 'tests'], ['plank', 'Планка', 'с', 1, 'tests'], ['squat', 'Присідання', 'разів', 1, 'tests'], ['reach', 'До підлоги', 'см', -1, 'tests'],
];
const series = ([k, , , , list]) => S[list].filter(r => Number.isFinite(r[k])).map(r => ({ d: r.date, v: r[k] }));
function delta(from, to, dir, unit, tail) {
  const x = +(to - from).toFixed(1);
  if (!x) return h('span', { className: 'soft' }, `без змін ${tail}`);
  return h('span', { className: x * dir > 0 ? 'good' : 'bad' }, `${x > 0 ? '+' : '−'}${show(Math.abs(x))} ${unit} ${tail}`);
}
function chart(pts, H, labels) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('height', H); svg.setAttribute('aria-hidden', 'true');
  const draw = () => {
    const W = svg.clientWidth; if (!W) return;
    const vs = pts.map(p => p.v), lo = Math.min(...vs), hi = Math.max(...vs), t = pts.map(p => +parse(p.d)), t0 = t[0], t1 = t.at(-1), pad = labels ? 26 : 7;
    const xy = pts.map((p, i) => [8 + (t1 > t0 ? (t[i] - t0) / (t1 - t0) : 0) * (W - 16), hi > lo ? pad + (hi - p.v) / (hi - lo) * (H - 2 * pad) : H / 2]);
    const el = (n, a, txt) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (txt) e.textContent = txt; return e; };
    svg.replaceChildren(el('polyline', { points: xy.map(p => p.join()).join(' '), fill: 'none', stroke: 'var(--good)', 'stroke-width': 3, 'stroke-linejoin': 'round' }),
      ...xy.filter((_, i) => labels || i === xy.length - 1).map(([x, y]) => el('circle', { cx: x, cy: y, r: 5, fill: 'var(--good)' })),
      ...(labels ? [0, pts.length - 1].map(i => el('text', { x: i ? W - 2 : 2, y: (i ? xy[i][1] > xy[i - 1][1] : xy[0][1] >= xy[1][1]) ? xy[i][1] + 22 : xy[i][1] - 11, 'text-anchor': i ? 'end' : 'start', fill: 'currentColor', 'font-size': 14 }, `${show(pts[i].v)} · ${date(pts[i].d)}`)) : []));
  };
  new ResizeObserver(draw).observe(svg);
  return svg;
}
function metric(m, big) {
  const [, name, unit, dir] = m, pts = series(m), last = pts.at(-1);
  if (!last) return big ? null : div('m', h('div', {}, h('h3', {}, name), h('small', {}, 'ще немає запису')), btn('goto-' + m[0], 'Записати', () => go('progress')));
  const text = h('div', {}, h('small', {}, `${name} · ${date(last.d)}`), div('big', show(last.v), ' ', h('span', {}, unit)),
    pts.length > 1 ? h('div', {}, delta(pts[0].v, last.v, dir, unit, 'від старту')) : h('small', {}, 'це твоя точка старту'),
    pts.length > 2 && h('div', {}, delta(pts.at(-2).v, last.v, dir, unit, 'від минулого разу')));
  if (big) return h('div', { className: 'item' }, text, pts.length > 1 && chart(pts, 130, true));
  return div('m', text, pts.length > 1 && chart(pts, 48));
}

// ---------- відпочинок між підходами ----------
let restEnd = 0, restTimer;
function rest() {
  restEnd = Date.now() + 75000; clearInterval(restTimer); clearTimeout(toastTimer);
  const num = h('b', {});
  toastBox.replaceChildren(div('', h('span', {}, 'Відпочинок ', num), btn('rest-stop', 'Досить', () => { clearInterval(restTimer); toastBox.replaceChildren(); })));
  const tick = () => {
    const s = Math.ceil((restEnd - Date.now()) / 1000);
    if (!num.isConnected) return clearInterval(restTimer);
    if (s <= 0) { clearInterval(restTimer); return toast('Відпочинок скінчився, наступний підхід.'); }
    num.textContent = `${s} с`;
  };
  tick(); restTimer = setInterval(tick, 250);
}

// ---------- екрани ----------
const go = (tab, day) => { ui.tab = tab; if (day) ui.day = day; render(); scrollTo(0, 0); };
const clock = t => new Date(t).toTimeString().slice(0, 5);
function syncText() {
  if (!status.on) return 'Лише на цьому пристрої. Підключити телефон і ПК';
  if (status.kind === 'offline' || status.kind === 'limit') return 'Збережено тут, відправлю, щойно з’явиться зв’язок';
  if (status.error) return 'Синхронізація зупинилась. Що робити';
  if (status.at && !unsent()) return `Синхронізовано о ${clock(status.at)}`;
  return 'Синхронізую…';
}
const band = (title, sub, ...k) => div('band', div('wrap', btn('sync', syncText(), () => go('data'), 'sync'), h('h1', {}, title), sub && h('p', {}, sub), ...k));
// плеєр живе поза #app, тому оновлення записів його не перериває
const player = document.getElementById('player');
player.addEventListener('close', () => player.replaceChildren());
player.addEventListener('click', e => { if (e.target === player) player.close(); });
function play(t) {
  const id = VIDEO[t];
  if (!id) return window.open(videoUrl(t), '_blank', 'noopener');
  player.replaceChildren(div('head', h('h3', {}, t), btn('pl-x', 'Закрити', () => player.close())),
    h('iframe', { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`, title: `Відео: ${t}`, allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' }),
    h('div', { className: 'row' }, h('a', { href: `https://www.youtube.com/watch?v=${id}`, target: '_blank', rel: 'noopener' }, 'Відкрити на YouTube'), h('a', { href: videoUrl(t), target: '_blank', rel: 'noopener' }, 'Не працює? Інші відео')));
  player.showModal();
}
const video = t => btn(null, '▶ Відео', () => play(t), 'v', { 'aria-label': `Відео: ${t}` });
const toggle = (key, text) => btn('more-' + key, ui.open[key] ? 'Згорнути' : text, () => { ui.open[key] = !ui.open[key]; render(); }, 't', { 'aria-expanded': String(!!ui.open[key]) });
const tick = (d, info, key, text, withVideo) => div('ck', h('label', { className: 'ck', style: 'flex:1' },
  h('input', { type: 'checkbox', id: 'ck-' + key, checked: !!info.done[key], onchange: e => setDone(d, { [key]: e.target.checked }) }), h('span', {}, text)), withVideo && video(text));

function exItem(d, { key: id, x, log }) {
  const save = reps => { clear(...Array.from({ length: 12 }, (_, i) => `rep-${d}-${id}-${i}`)); return act(patch(`days/${d}`, { logs: { [id]: { level: x.level, sets: x.sets, target: x.target, reps } } })); };
  const over = o => { clear(`lvl-${id}`, `sets-${id}`, `target-${id}`); return act(patch('cfg/main', { over: { [id]: o } }), 'План вправи змінено.'); };
  const n = Math.min(12, x.sets);
  return div(`item${log ? ' done' : ''}`, div('head',
    h('div', {}, h('h3', {}, x.name), h('small', {}, log ? `Зроблено: ${log.reps.join(' + ')} ${x.unit}` : `${x.sets} × ${x.target} ${x.unit}`)),
    log ? btn('undo-' + id, 'Скасувати', () => act(patch(`days/${d}`, { logs: { [id]: null } })), 't') : btn('do-' + id, 'Зробив', () => save(Array(x.sets).fill(x.target)), 'p', { 'aria-label': `Зробив: ${x.name}` })),
    canLevelUp(id, plan()) && div('note', h('span', {}, 'Двічі поспіль виконано все. Час на складніший рівень.'), btn('up-' + id, 'Ускладнити', () => over({ level: x.level + 1, target: 0 }), 'p')),
    h('div', { className: 'row' }, video(x.name), toggle(id, 'Як робити, інший результат')),
    ui.open[id] && div('more', h('p', {}, x.how),
      h('div', { className: 'row' }, Array.from({ length: n }, (_, i) => input(`rep-${d}-${id}-${i}`, `Підхід ${i + 1}`, { value: log?.reps[i] ?? '', placeholder: String(x.target) })),
        btn('save-' + id, 'Записати', () => {
          const reps = Array.from({ length: n }, (_, i) => toNum(val(`rep-${d}-${id}-${i}`)) ?? x.target);
          if (reps.some(r => !(r >= 0))) return toast('Впиши числа повторів.');
          save(reps);
        })),
      h('div', { className: 'row' }, select(`lvl-${id}`, 'Рівень', x.levels.map((l, i) => [String(i), `${i + 1}. ${l[0]}`]), String(x.level)),
        input(`sets-${id}`, 'Підходів', { value: x.sets }), input(`target-${id}`, 'Повторів / секунд', { value: x.target }),
        btn('plan-' + id, 'Змінити план', () => {
          const level = +val(`lvl-${id}`), sets = Math.round(toNum(val(`sets-${id}`))), target = Math.round(toNum(val(`target-${id}`)));
          if (!(sets >= 1 && sets <= 12 && target >= 1)) return toast('Підходів має бути від 1 до 12, повторів хоча б 1.');
          over({ level, ...(sets !== x.sets && { sets }), target: level !== x.level && target === x.target ? 0 : target });
        }))));
}
function startBtn(d, info) {
  if (!info.title || d > today()) return null;
  const all = steps(info), n = all.filter(s => s.ok).length;
  return n < all.length && btn('start', n ? `Продовжити тренування, ${n} з ${all.length}` : 'Почати тренування', () => openWorkout({ h, div, btn, dayInfo, plan, render }, d), 'start');
}
function todayView() {
  const d = ui.day, info = dayInfo(d), week = weekOf(d), wd = parse(d).getDay();
  const all = [...info.items.map(i => i.ok), ...FOOD.map(([k]) => !!info.done[k])], n = all.filter(Boolean).length, left = all.length - n;
  const mon = parse(d); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(mon); x.setDate(x.getDate() + i); return iso(x); });
  const mark = { full: '✓', part: '½', miss: '✕', rest: '·', wait: '' }, word = { full: 'зроблено', part: 'частково', miss: 'пропущено', rest: 'відпочинок', wait: 'попереду' };
  const move = k => { const x = parse(d); x.setDate(x.getDate() + k); ui.day = iso(x); render(); };
  const own = plan().custom[wd] || [];
  const list = i => i.kind === 'ex' ? exItem(d, i) : i.kind === 'own'
    ? div(`item${i.ok ? ' done' : ''}`, div('head', h('h3', {}, i.title), btn('own-' + i.key, i.ok ? 'Скасувати' : 'Зробив', () => setDone(d, { [i.key]: !i.ok }), i.ok ? 't' : 'p')),
      h('div', {}, del('rm-' + i.key, () => act(patch('cfg/main', { custom: { [wd]: own.filter(t => t !== i.title) } })))))
    : div(`item${i.ok ? ' done' : ''}`, div('head', h('div', {}, h('h3', {}, i.title), h('small', {}, `${i.list.filter(([k]) => info.done[k]).length} з ${i.list.length}`)),
      btn('all-' + i.key, i.ok ? 'Скасувати' : 'Зробив', () => setDone(d, Object.fromEntries(i.list.map(([k]) => [k, !i.ok]))), i.ok ? 't' : 'p', { 'aria-label': `${i.ok ? 'Скасувати' : 'Зробив'}: ${i.title}` })),
      h('div', {}, toggle(i.key, 'Показати по пунктах')), ui.open[i.key] && div('more', i.list.map(([k, t]) => tick(d, info, k, t, i.video))));
  return [
    band(date(d, { weekday: 'long', day: 'numeric', month: 'long' }), `${week > WEEKS ? '16 тижнів пройдено' : `Тиждень ${Math.max(1, week)} з ${WEEKS}`} · ${info.title || 'відпочинок'}`,
      div('count', h('span', { className: 'big' }, `${n} з ${all.length}`), h('span', {}, left ? `лишилось ${left} ${plural(left, 'справа', 'справи', 'справ')}` : 'усе зроблено')),
      div('bar', h('i', { style: `width:${n / all.length * 100}%` })),
      startBtn(d, info),
      div('week', days.map(x => { const s = dayInfo(x).state; return btn('d-' + x, [date(x, { weekday: 'short' }), h('b', {}, mark[s] || String(parse(x).getDate()))], () => { ui.day = x; render(); }, `${s === 'full' ? 'full' : ''}${x === d ? ' on' : ''}`, { 'aria-label': `${date(x)}: ${word[s]}`, 'aria-pressed': String(x === d) }); })),
      h('div', { className: 'row', style: 'margin-top:10px' }, btn('prev', '← Тиждень', () => move(-7), 't', { style: 'color:#dcebe2' }), d !== today() && btn('now', 'Сьогодні', () => { ui.day = today(); render(); }, 't', { style: 'color:var(--y)' }), btn('next', 'Тиждень →', () => move(7), 't', { style: 'color:#dcebe2' }))),
    div('wrap cols',
      h('div', {},
        h('section', {}, h('div', { className: 'head' }, h('h2', {}, info.title ? 'Тренування' : 'Сьогодні без тренування'), info.title && btn('rest', 'Відпочинок 75 с', rest)),
          info.title && week <= 2 && h('p', { className: 'soft', style: 'padding-bottom:12px' }, 'Перші 2 тижні легко: лишай 3–4 повтори в запасі. Біль у грудях, запаморочення чи незвична задишка: зупинись і звернись до лікаря.'),
          info.items.map(list),
          info.title && div('item', h('div', { className: 'row' }, input('own-new', 'Своя вправа на цей день тижня', { inputMode: 'text', maxLength: 120, style: 'width:260px' }), btn('own-add', 'Додати', () => {
            const t = val('own-new'); if (!t || own.includes(t)) return; clear('own-new'); act(patch('cfg/main', { custom: { [wd]: [...own, t] } }));
          })))),
        h('section', {}, h('h2', {}, 'Звички дня'), FOOD.map(([k, t]) => tick(d, info, k, t)), tick(d, info, 'bonus', 'Бонус удвох: планка 1 хв, прес 25–30, віджимання 5'))),
      h('div', {}, h('section', {}, h('h2', {}, 'Мої показники'), METRICS.slice(0, 4).map(m => metric(m)), btn('all-m', 'Усі показники й заміри', () => go('progress'))), totals())),
  ];
}
function allDays() {
  const out = [];
  for (const x = parse(START); weekOf(iso(x)) <= WEEKS; x.setDate(x.getDate() + 1)) if (DAYS[x.getDay()]) out.push(iso(x));
  return out;
}
function totals() {
  const past = allDays().filter(d => d <= today()).map(dayInfo), c = s => past.filter(p => p.state === s).length;
  return h('section', {}, h('h2', {}, 'Від початку плану'), [['Зроблено повністю', c('full')], ['Зроблено частково', c('part')], ['Пропущено', c('miss')]].map(([t, v]) => div('log', h('span', {}, t), h('b', {}, String(v)))));
}
function planView() {
  const days = allDays();
  return [band('План на 16 тижнів', `${date(days[0])} – ${date(days.at(-1), { day: 'numeric', month: 'long', year: 'numeric' })}. Торкнись дня, щоб відкрити його.`),
    div('wrap cols', h('div', {}, h('section', {}, div('grid', h('small', {}, 'Тиж'), ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'].map(x => h('small', { style: 'text-align:center' }, x)),
      Array.from({ length: WEEKS }, (_, w) => [h('small', {}, String(w + 1)), [1, 2, 3, 4, 5].map(n => {
        const d = days.find(x => weekOf(x) === w + 1 && parse(x).getDay() === n); if (!d) return h('span');
        const s = dayInfo(d).state;
        return btn('p-' + d, s === 'full' ? '✓' : s === 'miss' ? '✕' : String(parse(d).getDate()), () => go('today', d), `${s}${d === today() ? ' on' : ''}`, { 'aria-label': `${date(d)}, ${{ full: 'зроблено', part: 'частково', miss: 'пропущено', wait: 'попереду' }[s]}` });
      })]))), totals()),
    h('div', {}, h('section', {}, h('h2', {}, 'Що в який день'), Object.entries(DAYS).map(([k, [t, ids]]) => div('item', h('h3', {}, `${['', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця'][k]}: ${t.toLowerCase()}`), h('small', {}, ids.map(id => exercise(id, plan(), 1).title).join(', '))))),
      h('section', {}, h('h2', {}, 'Правила'), h('ul', { style: 'padding-left:20px;margin:0' }, ['Тижні 1–2 по 2 підходи, далі по 3.', 'Рівень росте, коли двічі поспіль виконано всі повтори.', 'Видих на зусиллі, не затримуй дихання.', 'Солодкі напої замінити водою чи чаєм, половина тарілки овочі.', 'Сон 7–9 годин.', 'Якщо біль у попереку віддає в ногу, є оніміння або гіршає, зупинись і йди до лікаря.'].map(t => h('li', {}, t))))))];
}
function recordForm(list, title, cols, hint) {
  const ids = cols.map(([k]) => `f-${list}-${k}`);
  return h('section', {}, h('h2', {}, title), h('p', { className: 'soft', style: 'padding-bottom:12px' }, hint),
    h('div', { className: 'row' }, cols.map(([k, t], i) => input(ids[i], t)), input(`f-${list}-date`, 'Дата', { type: 'date', value: today() }), btn(`f-${list}-ok`, 'Зберегти', async () => {
      const v = ids.map(i => toNum(val(i))), d = val(`f-${list}-date`);
      if (v.every(x => x === null)) return toast('Впиши хоча б одне число.');
      if (!d || v.some(x => x !== null && !(x >= 0))) return toast('Перевір числа й дату.');
      const rec = { date: d, ...Object.fromEntries(cols.map(([k], i) => [k, v[i]])) };
      if (await act(add(list, rec), 'Записано.')) { clear(...ids, `f-${list}-date`); render(); }
    }, 'p')),
    S[list].length > 0 && h('div', { style: 'margin-top:12px' }, toggle('h-' + list, `Усі записи (${S[list].length})`), ui.open['h-' + list] && [...S[list]].reverse().map(r => div('log',
      h('span', {}, h('b', {}, date(r.date)), ' ', cols.filter(([k]) => r[k] != null).map(([k, t]) => `${t.toLowerCase()} ${show(r[k])}`).join(', ')), del('x-' + r.id, () => act(remove(list, r.id)))))));
}
const readImage = file => new Promise((res, rej) => {
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    res(c.toDataURL('image/jpeg', .85));
  };
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('фото не вдалося відкрити')); };
  img.src = url;
});
const VIEW = [['front', 'Спереду'], ['left', 'Лівий бік'], ['right', 'Правий бік'], ['back', 'Ззаду']];
function photosView() {
  const day = ui.drafts['ph-date'] || today(), when = input('ph-date', 'Дата фото', { type: 'date', value: today() });
  when.addEventListener('change', () => { document.activeElement?.blur(); render(); });
  const slot = ([v, t]) => {
    const have = S.photos.some(p => p.view === v && p.date === day);
    const file = h('input', { type: 'file', accept: 'image/*', id: 'ph-' + v, className: 'hide', 'aria-label': `Додати фото: ${t}`, onchange: async () => {
      if (!file.files[0]) return;
      const f = file.files[0]; toast('Зберігаю фото…');
      await act(readImage(f).then(url => addPhoto(url, { view: v, date: day })), `${t}: збережено.`);
    } });
    return h('label', { className: have ? 'slot has' : 'slot' }, h('b', {}, t), h('span', {}, have ? '✓ є, додати ще' : '+ Додати'), file);
  };
  return h('section', {}, h('h2', {}, 'Фото: було і стало'), h('p', { className: 'soft', style: 'padding-bottom:12px' }, 'Раз на 2 тижні, зранку, на тому самому місці, на повний зріст. Зніми себе з чотирьох боків.'),
    when, div('slots', VIEW.map(slot)),
    [...VIEW, ['side', 'Збоку (бік не вказано)']].map(([v, t]) => {
      const ps = S.photos.filter(p => p.view === v); if (!ps.length) return null;
      const pane = (side, def) => {
        const key = `ph-${v}-${side}`, p = ps.find(x => x.id === ui.drafts[key]) || def, s = select(key, side === 'a' ? 'Було' : 'Стало', ps.map(x => [x.id, date(x.date)]), p.id);
        s.addEventListener('change', () => render());
        return h('div', {}, s, p.url ? h('img', { src: p.url, alt: `${t}, ${date(p.date)}` }) : h('p', { className: 'soft' }, 'Фото ще завантажується з іншого пристрою.'),
          p.metrics && Object.entries(p.metrics).map(([k, x]) => h('div', {}, h('small', {}, `${k}: ${x}`))), v === 'side' && h('div', { className: 'row' }, btn(`${key}-l`, 'Це лівий бік', () => { clear(key); act(setView(p, 'left')); }), btn(`${key}-r`, 'Це правий бік', () => { clear(key); act(setView(p, 'right')); })),
          p.url && v !== 'back' && btn(`${key}-an`, p.metrics ? 'Проаналізувати ще раз' : 'Аналіз постави', async e => {
            e.target.disabled = true; e.target.textContent = 'Аналізую…';
            try {
              const img = new Image(); img.src = p.url; await img.decode();
              const m = await analyzePhoto(img, v !== 'front');
              if (!m) { toast('Не бачу тіло повністю. Зроби фото на повний зріст при хорошому світлі.'); return render(); }
              await act(setMetrics(p, m));
            } catch (x) { toast('Аналіз не вдався. Перший раз потрібен інтернет.'); render(); }
          }), del(`${key}-x`, () => { clear(key); act(removePhoto(p)); }));
      };
      return h('div', { style: 'margin-top:18px' }, h('h3', {}, t), div('two', pane('a', ps[0]), ps.length > 1 && pane('b', ps.at(-1))));
    }),
  );
}
let videoNote = '';
function techView() {
  const say = t => { videoNote = t; const el = document.getElementById('vt-out'); if (el) el.textContent = t; };
  const file = h('input', { type: 'file', accept: 'video/*', id: 'vt-file', onchange: async () => {
    if (!file.files[0]) return;
    say('Аналізую…');
    try {
      const r = await analyzeVideo(file.files[0], val('vt-joint'), p => say(`Аналізую… ${p}%`));
      say(r ? `Найменший кут ${r.min}°, найбільший ${r.max}°. Менший найменший кут означає глибший рух.` : 'Не бачу суглоб. Зніми збоку, щоб було видно все тіло.');
    } catch (e) { say('Аналіз не вдався. Перший раз потрібен інтернет. ' + e.message); }
  } });
  return h('section', {}, h('h2', {}, 'Перевірити техніку по відео'), h('p', { className: 'soft', style: 'padding-bottom:12px' }, 'Коротке відео збоку, до 15 с. Воно не зберігається й нікуди не відправляється.'),
    h('div', { className: 'row' }, select('vt-joint', 'Що міряти', Object.entries(JOINTS).map(([k, [n]]) => [k, n])), h('label', { className: 'f' }, 'Відео', file)), h('p', { id: 'vt-out', 'aria-live': 'polite' }, videoNote));
}
function progressView() {
  const shown = METRICS.map(m => metric(m, true)).filter(Boolean);
  return [band('Прогрес', 'Різниця від першого запису й від минулого разу.'),
    div('wrap cols', h('div', {}, h('section', {}, h('h2', {}, 'Як змінюється'), shown.length ? shown : h('p', { className: 'soft' }, 'Запиши перші заміри й тести. Це буде точка «було», від якої рахується різниця.')), photosView()),
      h('div', {}, recordForm('measures', 'Записати заміри', [['weight', 'Вага, кг'], ['waist', 'Талія, см'], ['arm', 'Рука, см']], 'Раз на 2 тижні, зранку натще. Талія на рівні пупка.'),
        recordForm('tests', 'Записати тести', [['push', 'Віджимань'], ['plank', 'Планка, с'], ['squat', 'Присідань'], ['reach', 'До підлоги, см']], 'Тижні 1, 5, 9, 13, 16. «До підлоги»: відстань від пальців при нахилі з прямими ногами.'), techView()))];
}
function journal(list, title, selects, hint) {
  const ids = selects.map((_, i) => `j-${list}-${i}`), week = iso(new Date(Date.now() - 6 * 864e5)), rows = S[list];
  const top = v => Object.entries(v.reduce((a, x) => ((a[x] = (a[x] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1])[0]?.[0];
  return h('section', {}, h('h2', {}, title), h('p', { className: 'soft', style: 'padding-bottom:12px' }, hint),
    h('div', { className: 'row' }, selects.map(([t, o], i) => select(ids[i], t, o.map(x => [x, x]))), input(`j-${list}-at`, 'Коли (порожньо: зараз)', { type: 'datetime-local' }), btn(`j-${list}-ok`, 'Додати', async () => {
      const now = new Date(), at = val(`j-${list}-at`) || `${iso(now)}T${now.toTimeString().slice(0, 5)}`;
      if (await act(add(list, { at, values: ids.map(val) }), 'Записано.')) { clear(`j-${list}-at`); render(); }
    }, 'p')),
    rows.length > 0 && h('div', { style: 'margin-top:12px' }, h('p', {}, `За 7 днів записів: ${rows.filter(x => x.at >= week).length}. Найчастіше близько ${top(rows.map(x => x.at.slice(11, 13)))}:00.`),
      toggle('h-' + list, `Усі записи (${rows.length})`), ui.open['h-' + list] && [...rows].reverse().map(r => div('log', h('span', {}, h('b', {}, `${date(r.at.slice(0, 10))}, ${r.at.slice(11, 16)}`), ' ', r.values.join(', ')), del('x-' + r.id, () => act(remove(list, r.id)))))));
}
function journalView() {
  const slips = new Set(S.habit.filter(x => x.values[0] === 'Зрив').map(x => x.at.slice(0, 10)));
  const last = Array.from({ length: 7 }, (_, i) => iso(new Date(Date.now() - i * 864e5))).filter(d => d >= START);
  return [band('Журнал', 'Просто фіксуй. За 2 тижні побачиш, коли й чому тягне.'),
    div('wrap cols', h('div', {}, journal('sweets', 'Солодке', [['Що', ['Цукерки / шоколад', 'Випічка', 'Солодкий напій', 'Морозиво', 'Інше']], ['Чому', ['Голод', 'Нудьга', 'Стрес / сум', 'За компанію', 'Після їжі']]], 'Запис займає кілька секунд.')),
      h('div', {}, journal('habit', 'Звичка', [['Результат', ['Був потяг, втримався', 'Зрив']], ['Тригер', ['Нудьга', 'Перед сном', 'Стрес / сум', 'Самотність', 'Контент у телефоні', 'Інше']]], 'Бачиш тільки ти.'),
        div('note', h('b', {}, `Спокійних днів: ${last.filter(d => !slips.has(d)).length} з останніх ${last.length}`), h('span', {}, 'Зрив не скасовує прогрес. Потяг минає: 10 хвилин на віджимання, душ або вихід із кімнати. Якщо не відпускає, поговори з психологом.'))))];
}
let importNote = '', linkNote = '', busy = false, linked = null;
const SITE = 'https://bp-sf-t.github.io/forma/';
const phone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
// пароль видно одразу: так менше помилок і його легко переписати
const passField = (id, label) => h('label', { className: 'f wide' }, label, h('input', { id, type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false }));
const field = id => document.getElementById(id).value.trim();
async function link(fn) {
  if (busy) return; busy = true;
  const say = t => { linkNote = t; const el = document.getElementById('link-note'); if (el) el.textContent = t; };
  say('Підключаю, це кілька секунд…');
  try {
    await fn(); document.activeElement?.blur(); status.on = true; clear('k-code'); linkNote = ''; linked = { wait: true }; render();
    await syncNow(); linked = {}; render(); scrollTo(0, 0);
  } catch (e) { say(`Не вийшло: ${e.message}.`); }
  busy = false;
}
const ext = (href, t) => h('a', { href, target: '_blank', rel: 'noopener', className: 'go' }, t);
const copyBtn = (id, text, value, said) => btn(id, text, async () => { try { await navigator.clipboard.writeText(value); toast(said); } catch { toast('Не вдалося скопіювати.'); } });

// ---------- сканер QR просто в застосунку (для сайту, відкритого з іконки) ----------
async function scan() {
  let stream, live = true;
  const note = h('p', { 'aria-live': 'polite' }, 'Наведи камеру на QR-код на екрані ПК.'), cam = h('video', { muted: true, playsInline: true, className: 'cam' });
  cam.setAttribute('playsinline', '');
  const stop = () => { live = false; stream?.getTracks().forEach(t => t.stop()); };
  const { default: jsQR } = await import('./jsqr.js');
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const read = (src, w, h0) => {
    const k = Math.min(1, 900 / Math.max(w, h0)); canvas.width = w * k; canvas.height = h0 * k; ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (!hit?.data) return false;
    if (!hit.data.includes('#c=')) { note.textContent = 'Це інший QR-код. Потрібен той, що у «Формі» на ПК, вкладка «Дані».'; return false; }
    ui.drafts['k-code'] = hit.data.split('#c=')[1]; player.close(); render(); document.getElementById('k-pass2')?.focus(); return true;
  };
  const shot = h('input', { type: 'file', accept: 'image/*', id: 'qr-shot', onchange: async () => {
    if (!shot.files[0]) return;
    try { const im = await createImageBitmap(shot.files[0]); if (!read(im, im.width, im.height)) note.textContent = 'На фото не видно QR-коду. Зніми його ближче й рівно.'; } catch { note.textContent = 'Не вдалося відкрити фото.'; }
  } });
  player.replaceChildren(div('head', h('h3', {}, 'Сканувати QR-код'), btn('pl-x', 'Закрити', () => player.close())), cam, note, h('label', { className: 'f' }, 'Або сфотографуй QR-код', shot));
  player.addEventListener('close', stop, { once: true }); player.showModal();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (!live) return stop();
    cam.srcObject = stream; await cam.play();
    const loop = () => { if (live && !(cam.videoWidth && read(cam, cam.videoWidth, cam.videoHeight))) setTimeout(loop, 150); };
    loop();
  } catch { if (live) { cam.remove(); note.textContent = 'Камера недоступна. Сфотографуй QR-код кнопкою нижче.'; } }
}

function joinView() {
  const code = ui.drafts['k-code'];
  if (code) return h('section', { className: 'more' }, h('h2', {}, 'Лишилось ввести пароль'), h('p', {}, 'Той самий, що ти придумав на ПК.'),
    passField('k-pass2', 'Пароль'), btn('k-go2', 'Підключити', () => link(() => connectByCode(code, field('k-pass2'))), 'p'),
    h('p', { id: 'link-note', 'aria-live': 'polite', className: 'bad' }, linkNote), btn('k-back', 'Сканувати інший код', () => { clear('k-code'); linkNote = ''; render(); }, 't'));
  return h('section', { className: 'more' }, h('h2', {}, 'Підключити цей пристрій до ПК'),
    h('ol', { className: 'steps' }, h('li', {}, 'На ПК відкрий «Форму», вкладку «Дані». Там буде великий QR-код.'), h('li', {}, 'Тут натисни «Сканувати» й наведи камеру на нього.'), h('li', {}, 'Введи пароль. Усе.')),
    btn('scan', 'Сканувати QR-код', () => scan().catch(() => toast('Сканер не відкрився. Онови сторінку.')), 'p'),
    h('p', { className: 'soft' }, 'Замість QR-коду на ПК кроки налаштування? Тоді спершу пройди їх там.'),
    toggle('paste', 'Вставити код вручну'), ui.open.paste && h('div', { className: 'row' }, input('k-paste', 'Код із ПК', { inputMode: 'text', style: 'width:220px' }), btn('k-use', 'Далі', () => { const c = val('k-paste'); if (c.length < 60) return toast('Код неповний, скопіюй його ще раз.'); ui.drafts['k-code'] = c; clear('k-paste'); render(); })),
    btn('mode-new', 'Налаштувати з нуля на цьому пристрої', () => { ui.join = false; render(); }, 't'));
}
function setupView() {
  const n = ui.step || 1, next = k => { ui.step = k; linkNote = ''; render(); };
  const nav2 = (...k) => h('div', { className: 'row' }, ...k, n > 1 && btn('st-back', 'Назад', () => next(n - 1), 't'));
  const steps = {
    1: () => [h('h3', {}, 'Створи сховище для записів'), h('p', {}, 'Це твоя закрита папка на GitHub. Її бачиш лише ти.'),
      h('ol', { className: 'steps' }, h('li', {}, 'Відкрий GitHub кнопкою нижче. Назва forma-data і «Private» уже вписані.'), h('li', {}, 'Увімкни «Add README».'), h('li', {}, 'Натисни зелену кнопку «Create repository».'), h('li', {}, 'Повернись на цю вкладку.')),
      ext('https://github.com/new?owner=BP-SF-T&name=forma-data&visibility=private', '1. Відкрити GitHub'), nav2(btn('st-next', '2. Створив, далі', () => next(2)))],
    2: () => [h('h3', {}, 'Створи ключ до цього сховища'), h('p', {}, 'Ключ дозволяє «Формі» зберігати записи саме в цю папку й нікуди більше.'),
      h('ol', { className: 'steps' }, h('li', {}, 'Відкрий сторінку ключа кнопкою нижче.'), h('li', {}, '«Expiration»: вибери Custom і дату в травні 2027.'), h('li', {}, '«Repository access»: вибери «Only select repositories», а в списку forma-data.'), h('li', {}, 'Перевір, що в «Permissions» є Contents: Read and write.'), h('li', {}, 'Натисни «Generate token» і скопіюй довгий рядок, що починається з github_pat_.')),
      ext(TOKEN_URL, '1. Відкрити сторінку ключа'), nav2(btn('st-next', '2. Скопіював, далі', () => next(3)))],
    3: () => [h('h3', {}, 'Встав ключ і придумай пароль'), h('label', { className: 'f wide' }, 'Ключ GitHub', h('input', { id: 'k-token', type: 'password', autocomplete: 'off' })),
      passField('k-pass', 'Пароль, від 10 символів'), h('p', {}, h('b', {}, 'Запиши пароль.'), ' Його ти введеш на телефоні. Відновити його не можна.'),
      nav2(btn('k-go', 'Увімкнути', () => {
        const t = field('k-token'), p = field('k-pass');
        if (!/^(github_pat_|ghp_)\w+$/.test(t)) return toast('Ключ має починатися з github_pat_. Скопіюй його ще раз.');
        if (p.length < 10) return toast('Пароль має бути від 10 символів.');
        link(() => connect(t, p, true));
      }, 'p'))],
  };
  return h('section', { className: 'more' }, h('small', {}, `Крок ${n} з 3`), ...steps[n](), h('p', { id: 'link-note', 'aria-live': 'polite', className: 'bad' }, linkNote),
    btn('mode-2', 'Уже налаштував на іншому пристрої', () => { ui.join = true; render(); }, 't'));
}
function qrSvg(text) {
  const q = qrcode(0, 'L'); q.addData(text); q.make(); const n = q.getModuleCount(), NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path'); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  svg.setAttribute('viewBox', `0 0 ${n + 8} ${n + 8}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR-код підключення'); svg.style.cssText = 'background:#fff;max-width:340px;border-radius:12px'; path.setAttribute('d', d); path.setAttribute('fill', '#000'); svg.append(path); return svg;
}
function stateBox() {
  if (linked?.wait) return div('note', h('h2', {}, 'Підключено, переношу записи…'), h('p', {}, 'Не закривай сторінку, це кілька секунд.'));
  const days = Object.values(S.days).filter(d => Object.keys(d.logs).length || Object.keys(d.done).length).length, rec = S.measures.length + S.tests.length + S.sweets.length + S.habit.length;
  if (!status.on) return div('note', h('h2', {}, 'Синхронізація вимкнена'), h('p', {}, 'Записи є лише на цьому пристрої, інші їх не бачать.'));
  if (status.error) return div('note', h('h2', { className: 'bad' }, 'Синхронізація зупинилась'), h('p', {}, `${status.error}.`),
    status.kind === 'auth' && h('p', {}, 'Відключи цей пристрій унизу, створи новий ключ і ввімкни знову з тим самим паролем. Записи нікуди не зникнуть.'), h('div', {}, btn('sync-now', 'Спробувати ще', () => syncNow(), 'p')));
  return div('note', h('h2', { className: 'good' }, linked ? '✓ Готово, пристрій підключено' : '✓ Синхронізація увімкнена'),
    h('p', {}, `Тут і на інших пристроях: днів із відмітками ${days}, замірів і записів ${rec}, фото ${S.photos.length}.`),
    h('div', { className: 'row' }, linked && btn('done', 'До тренування', () => { linked = null; go('today'); }, 'p'), btn('sync-now', 'Оновити зараз', () => syncNow()), status.at > 0 && h('small', {}, `Останній раз о ${clock(status.at)}`)));
}
function syncView() {
  if (!connected()) return [stateBox(), (ui.join ?? (phone() || !!ui.drafts['k-code'])) ? joinView() : setupView()];
  const url = `${SITE}#c=${linkCode()}`, show = !phone() || ui.open.qr;
  return [stateBox(), h('section', { className: 'more' }, h('h2', {}, phone() ? 'Підключити ще один пристрій' : 'Підключити телефон'),
    phone() && toggle('qr', 'Показати QR-код'),
    show && [div('qr', qrSvg(url), h('div', {}, h('ol', { className: 'steps' }, h('li', {}, 'Наведи камеру телефона на цей код і відкрий посилання.'), h('li', {}, 'Введи пароль.')),
      h('p', { style: 'margin-top:14px' }, 'Користуєшся іконкою «Форма» на екрані телефона? Відкрий її, далі «Дані», «Сканувати QR-код».'))),
      h('p', { className: 'soft' }, 'Без пароля цей код нічого не відкриває.'), toggle('nocam', 'Камера не працює'), ui.open.nocam && h('div', {}, copyBtn('copy', 'Скопіювати код', url, 'Скопійовано. На телефоні: «Дані», «Вставити код вручну».'))]),
    h('div', {}, (() => { const b = del('off', async () => { await disconnect(); status.on = false; linked = null; Object.assign(status, { error: '', kind: '', at: 0 }); render(); }); b.textContent = 'Відключити цей пристрій'; return b; })())];
}
function dataView() {
  const file = h('input', { type: 'file', accept: '.json,application/json', id: 'imp', onchange: async () => {
    if (!file.files[0]) return;
    try { const n = await importFile(await file.files[0].text()); importNote = n ? `Додано записів: ${n}.` : 'Нового у файлі немає.'; }
    catch (e) { importNote = `Не вдалося: ${e.message}.`; }
    render();
  } });
  return [band('Дані', 'Телефон, ПК і резервна копія.'),
    div('wrap cols', h('div', {}, syncView()),
      h('div', {}, h('section', {}, h('h2', {}, 'Копія у файл'), h('p', { className: 'soft', style: 'padding-bottom:12px' }, 'У файлі всі записи й фото без шифрування, нікому його не надсилай. Відновлення лише додає те, чого немає, і нічого не затирає.'),
        btn('exp', 'Зберегти копію', () => {
          const a = h('a', { href: URL.createObjectURL(new Blob([exportText()], { type: 'application/json' })), download: `forma-${today()}.json` });
          a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }),
        h('div', { style: 'margin-top:14px' }, h('label', { className: 'f' }, 'Відновити з файлу', file), h('p', { 'aria-live': 'polite' }, importNote)))))];
}

const VIEWS = { today: ['Сьогодні', todayView], progress: ['Прогрес', progressView], plan: ['План', planView], journal: ['Журнал', journalView], data: ['Дані', dataView] };
let pending = false;
function render() {
  pending = false;
  const f = document.activeElement, id = f?.id, sel = f?.selectionStart, y = scrollY;
  nav.replaceChildren(...Object.entries(VIEWS).map(([k, [t]]) => btn('nav-' + k, t, () => go(k), '', { 'aria-current': k === ui.tab ? 'page' : null })));
  app.replaceChildren(...VIEWS[ui.tab][1]());
  scrollTo(0, y);
  const el = id && document.getElementById(id);
  if (el) { el.focus({ preventScroll: true }); if (sel != null) try { el.setSelectionRange(sel, sel); } catch {} }
}
// оновлення з іншого пристрою не перебиває введення
const typing = () => app.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]):not([type=file]),select');
let frame;
const changed = () => { refresh(); if (typing()) { pending = true; return; } cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
app.addEventListener('focusout', () => setTimeout(() => pending && !typing() && render(), 250));
let seen = today();
document.addEventListener('visibilitychange', () => { if (!document.hidden && seen !== today()) { if (ui.day === seen) ui.day = today(); seen = today(); changed(); } });

// посилання з QR-коду: одразу відкрити підключення й прибрати код з адреси
if (location.hash.startsWith('#c=')) {
  ui.tab = 'data'; ui.join = true; ui.drafts['k-code'] = location.hash.slice(3);
  history.replaceState(null, '', location.pathname);
}
start(changed).catch(e => { console.error(e); toast(`Записи не відкрились: ${e.message}.`); render(); });
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
