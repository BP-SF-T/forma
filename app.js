import { START, WEEKS, EX, DAYS, WARMUP, STRETCH, iso, parse, weekOf, exercise, canLevelUp, videoUrl } from './logic.js';
import { state, save, putPhoto, delPhoto, photos, exportAll, importAll } from './store.js';
import { analyzePhoto, analyzeVideo, JOINTS } from './analyze.js';

// h() вставляє тексти лише як текст, тому введене користувачем не стає HTML
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in el ? (el[k] = v) : el.setAttribute(k, v);
  el.append(...kids.flat().filter(x => x !== null && x !== false && x !== undefined));
  return el;
}
const card = (...k) => h('div', { className: 'card' }, ...k);
const row = (...k) => h('div', { className: 'row' }, ...k);
const btn = (text, onclick, primary) => h('button', { type: 'button', textContent: text, onclick, className: primary ? 'p' : '' });
const num = (value, label) => h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: value ?? '', 'aria-label': label, placeholder: label });
const field = (label, el) => h('label', {}, label, el);
const video = name => h('a', { href: videoUrl(name), target: '_blank', rel: 'noopener', textContent: '▶ Відео', 'aria-label': `Відео: ${name}` });
const fmt = s => parse(s).toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'short' });
const table = (head, rows) => h('table', {}, h('tr', {}, head.map(x => h('th', {}, x))), rows.map(r => h('tr', {}, r.map(x => h('td', {}, x)))));
const today = () => iso(new Date());

let tab = 'today';
let day = today() < START ? START : today();
const app = document.getElementById('app');

function render() {
  const y = scrollY;
  app.replaceChildren(...[VIEWS[tab][1]()].flat());
  document.getElementById('nav').replaceChildren(...Object.entries(VIEWS).map(([k, [name]]) => {
    const b = btn(name, () => { tab = k; render(); scrollTo(0, 0); });
    if (k === tab) b.setAttribute('aria-current', 'page');
    return b;
  }));
  scrollTo(0, y);
}
const commit = () => { save(); render(); };

function shift(n) {
  const d = parse(day); d.setDate(d.getDate() + n); day = iso(d); render();
}

function exerciseCard(id) {
  const week = Math.max(1, weekOf(day));
  const x = exercise(id, state, week);
  const log = state.logs[day]?.[id];
  const inputs = Array.from({ length: x.sets }, (_, i) => num(log?.reps[i], `Підхід ${i + 1}`));
  const over = () => (state.over[id] ||= {});
  const sets = num(x.sets, 'Підходів'), target = num(x.target, 'Ціль');
  const select = h('select', { 'aria-label': 'Рівень' }, x.levels.map((l, i) => h('option', { value: i, textContent: `${i + 1}. ${l[0]}`, selected: i === x.level })));
  select.onchange = () => { Object.assign(over(), { level: +select.value, target: 0 }); commit(); };
  sets.onchange = () => { over().sets = Math.max(0, Math.round(+sets.value)); commit(); };
  target.onchange = () => { over().target = Math.max(0, Math.round(+target.value)); commit(); };
  return card(
    h('small', {}, x.title),
    h('h2', {}, x.name),
    h('div', {}, `${x.sets} × ${x.target} ${x.unit}`),
    h('small', {}, x.how),
    h('div', {}, video(x.name)),
    row(inputs),
    row(btn(log ? 'Записано ✓ (оновити)' : 'Записати', () => {
      const reps = inputs.map(i => (i.value === '' ? x.target : +i.value)); // порожнє поле = виконано ціль
      (state.logs[day] ||= {})[id] = { level: x.level, sets: x.sets, target: x.target, reps };
      commit();
    }, !log)),
    canLevelUp(id, state) && row(h('b', {}, 'Двічі поспіль виконано все.'), btn('Ускладнити', () => {
      Object.assign(over(), { level: x.level + 1, target: 0 }); commit();
    }, true)),
    h('details', {}, h('summary', {}, 'Змінити вправу'), row(field('Рівень', select)), row(field('Підходів', sets), field('Ціль', target))),
  );
}

const check = (key, text, withVideo) => {
  const box = h('input', { type: 'checkbox', checked: !!state.done[day]?.[key] });
  box.onchange = () => { (state.done[day] ||= {})[key] = box.checked; save(); };
  return h('div', {}, h('label', {}, box, text), withVideo && [' ', video(text)]);
};

function todayView() {
  const wd = parse(day).getDay();
  const week = weekOf(day);
  const plan = DAYS[wd];
  const head = [
    h('h1', {}, fmt(day)),
    row(btn('← День', () => shift(-1)), btn('Сьогодні', () => { day = today() < START ? START : today(); render(); }), btn('День →', () => shift(1))),
    h('small', {}, day < START ? 'До старту плану' : week > WEEKS ? '16 тижнів пройдено' : `Тиждень ${week} з ${WEEKS}`),
  ];
  const custom = state.custom[wd] || [];
  const extra = h('input', { placeholder: 'Своя вправа, напр. «Присідання біля стіни 3×30 с»', 'aria-label': 'Нова вправа', size: 30, maxLength: 120 });
  const food = card(h('h2', {}, 'Харчування'),
    check('protein', 'Білок у кожен прийом їжі'),
    check('nodrinks', 'Без солодких напоїв'),
    check('breaks', 'Вставав кожні 45–60 хв під час сидіння'),
  );
  const bonus = card(h('h2', {}, 'Бонус удвох'), check('bonus', 'Планка 1 хв, прес 25–30, віджимання 5'),
    h('small', {}, 'Якщо поперек болить, замість пресу зроби «мертвого жука».'));
  if (!plan) return [...head, card(h('h2', {}, 'Відпочинок'), 'Сьогодні без тренування.'), bonus, food];
  return [
    ...head,
    h('h2', {}, `${plan[0]} · ≈30 хв`),
    week <= 2 && card(h('small', {}, 'Перші 2 тижні легко: залишай 3–4 повтори в запасі. Біль у грудях, запаморочення чи незвична задишка — зупинись і звернись до лікаря.')),
    card(h('h2', {}, 'Розминка'), WARMUP.map((t, i) => check('w' + i, t, true))),
    card(h('small', {}, 'Видих на зусиллі, не затримуй дихання. Між підходами 60–90 с.')),
    ...plan[1].map(exerciseCard),
    card(h('h2', {}, 'Свої вправи на цей день тижня'),
      custom.map((t, i) => row(check('c' + t, t), btn('Прибрати', () => { custom.splice(i, 1); commit(); }))),
      row(extra, btn('Додати', () => { if (extra.value.trim()) { state.custom[wd] = [...custom, extra.value.trim()]; commit(); } }))),
    card(h('h2', {}, 'Розтяжка'), plan[2].flatMap(k => STRETCH[k].map((t, i) => check(k + i, t, true)))),
    bonus, food,
  ];
}

function planView() {
  const first = parse(START);
  first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const weeks = Array.from({ length: WEEKS }, (_, w) => {
    const cells = [1, 2, 3, 4, 5].map(n => {
      const d = new Date(first); d.setDate(d.getDate() + w * 7 + n - 1);
      const key = iso(d);
      if (key < START) return '·';
      return h('button', { type: 'button', textContent: state.logs[key] ? '✓' : d.getDate(), 'aria-label': fmt(key), onclick: () => { day = key; tab = 'today'; render(); } });
    });
    return [String(w + 1), ...cells];
  });
  return [
    h('h1', {}, 'План на 16 тижнів'),
    card(h('small', {}, 'Тижні 1–2: по 2 підходи, з 3-го по 3. Рівень росте, коли двічі поспіль виконано всі повтори. Кожні 4 тижні зроби тести в «Прогресі».')),
    card(table(['Тиж', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт'], weeks)),
    card(table(['День', 'Що робимо'], Object.entries(DAYS).map(([, [n, ids]], i) => [['Пн', 'Вт', 'Ср', 'Чт', 'Пт'][i], `${n}: ${ids.map(id => EX[id][0]).join(', ')}`]))),
  ];
}

// форма «поля + Зберегти» і таблиця з видаленням
function records(title, list, cols, hint) {
  const date = h('input', { type: 'date', value: today(), 'aria-label': 'Дата' });
  const inputs = cols.map(c => num('', c[1]));
  return card(h('h2', {}, title), hint && h('small', {}, hint),
    row(date, inputs),
    row(btn('Зберегти', () => {
      if (!date.value || inputs.every(i => i.value === '')) return;
      list.push(Object.fromEntries([['date', date.value], ...cols.map((c, i) => [c[0], inputs[i].value === '' ? null : +inputs[i].value])]));
      list.sort((a, b) => a.date.localeCompare(b.date));
      commit();
    }, true)),
    list.length ? table(['Дата', ...cols.map(c => c[1]), ''], list.map((r, i) => [fmt(r.date), ...cols.map(c => String(r[c[0]] ?? '—')), btn('✕', () => { if (confirm('Видалити запис?')) { list.splice(i, 1); commit(); } })])) : null,
  );
}

const readImage = file => new Promise((res, rej) => {
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => { // зменшуємо, щоб фото не займали багато памʼяті
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', .85));
  };
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Не вдалося відкрити фото.')); };
  img.src = url;
});

const metrics = m => (m ? table(['Показник', 'Значення'], Object.entries(m).map(([k, v]) => [k, String(v)])) : h('small', {}, 'Ще не проаналізовано.'));

function photoCard() {
  const view = h('select', { 'aria-label': 'Ракурс' }, h('option', { value: 'front', textContent: 'Спереду' }), h('option', { value: 'side', textContent: 'Збоку' }));
  const date = h('input', { type: 'date', value: today(), 'aria-label': 'Дата фото' });
  const file = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Фото' });
  const list = h('div');
  file.onchange = async () => {
    if (!file.files[0]) return;
    try {
      await putPhoto({ id: Date.now(), date: date.value || today(), view: view.value, url: await readImage(file.files[0]) });
      render();
    } catch (e) { alert('Фото не збережено: ' + e.message); }
  };
  photos().then(all => {
    for (const [v, label] of [['front', 'Спереду'], ['side', 'Збоку']]) {
      const items = all.filter(p => p.view === v);
      if (!items.length) continue;
      const pane = i => {
        const sel = h('select', { 'aria-label': 'Дата' }, items.map((p, j) => h('option', { value: j, textContent: fmt(p.date), selected: j === i })));
        const box = h('div');
        const show = () => {
          const p = items[sel.value];
          const run = btn('Аналізувати', async () => {
            run.disabled = true; run.textContent = 'Аналізую…';
            try {
              const img = new Image(); img.src = p.url; await img.decode();
              const m = await analyzePhoto(img, v === 'side');
              if (!m) { alert('Не бачу тіло повністю. Зроби фото на повний зріст, при хорошому світлі.'); return show(); }
              await putPhoto(Object.assign(p, { metrics: m })); show();
            } catch (e) { alert('Аналіз не вдався (перший раз потрібен інтернет). ' + e.message); show(); }
          }, !p.metrics);
          box.replaceChildren(h('img', { src: p.url, alt: `Фото ${label.toLowerCase()} ${fmt(p.date)}` }), metrics(p.metrics),
            row(run, btn('Видалити', async () => { if (confirm('Видалити фото?')) { await delPhoto(p.id); render(); } })));
        };
        sel.onchange = show; show();
        return h('div', {}, sel, box);
      };
      list.append(h('h2', {}, `${label}: було / стало`), h('div', { className: 'two' }, pane(0), pane(items.length - 1)));
    }
  }).catch(() => list.append('Фото недоступні: браузер блокує сховище (приватний режим?).'));
  return card(h('h2', {}, 'Фото тіла'),
    h('small', {}, 'Раз на 2 тижні: зранку, те саме місце й світло, на повний зріст, телефон на рівні пояса, руки трохи відведені від тіла, одяг облягає. Показники приблизні: порівнюй тенденцію, а не окрему цифру.'),
    row(view, date), row(file), list);
}

function videoCard() {
  const joint = h('select', { 'aria-label': 'Що міряти' }, Object.entries(JOINTS).map(([k, [n]]) => h('option', { value: k, textContent: n })));
  const file = h('input', { type: 'file', accept: 'video/*', 'aria-label': 'Відео' });
  const out = h('p', { 'aria-live': 'polite' });
  file.onchange = async () => {
    if (!file.files[0]) return;
    out.textContent = 'Аналізую…';
    try {
      const r = await analyzeVideo(file.files[0], joint.value, p => { out.textContent = `Аналізую… ${p}%`; });
      out.textContent = r ? `Найменший кут ${r.min}°, найбільший ${r.max}°. Менший найменший кут означає глибший рух.` : 'Не бачу суглоб. Зніми збоку, щоб було видно все тіло.';
    } catch (e) { out.textContent = 'Аналіз не вдався (перший раз потрібен інтернет). ' + e.message; }
    file.value = '';
  };
  return card(h('h2', {}, 'Техніка по відео'), h('small', {}, 'Коротке відео збоку (до 15 с). Воно не зберігається.'), row(joint), row(file), out);
}

const progressView = () => [
  h('h1', {}, 'Прогрес'),
  records('Заміри', state.measures, [['weight', 'Вага, кг'], ['waist', 'Талія, см'], ['arm', 'Рука, см']], 'Раз на 2 тижні, зранку натще. Талія на рівні пупка.'),
  records('Тести', state.tests, [['push', 'Віджимань'], ['plank', 'Планка, с'], ['squat', 'Присідань'], ['reach', 'До підлоги, см']], 'Тиждень 1, 5, 9, 13, 16. «До підлоги» — відстань від пальців при нахилі з прямими ногами.'),
  photoCard(),
  videoCard(),
];

// журнал із часом: солодке та звичка
function journal(title, list, selects, hint) {
  const picks = selects.map(([label, options]) => h('select', { 'aria-label': label }, options.map(o => h('option', { textContent: o }))));
  const now = new Date();
  const when = h('input', { type: 'datetime-local', value: `${iso(now)}T${now.toTimeString().slice(0, 5)}`, 'aria-label': 'Коли' });
  const top = values => Object.entries(values.reduce((a, v) => ((a[v] = (a[v] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1])[0];
  const week = iso(new Date(Date.now() - 6 * 864e5));
  const recent = list.filter(x => x.at >= week);
  const hour = top(list.map(x => x.at.slice(11, 13)));
  return card(h('h2', {}, title), h('small', {}, hint),
    row(when, picks),
    row(btn('Додати', () => {
      if (!when.value) return;
      list.push({ at: when.value, values: picks.map(p => p.value) });
      list.sort((a, b) => a.at.localeCompare(b.at));
      commit();
    }, true)),
    list.length ? h('p', {}, `За 7 днів записів: ${recent.length}. Найчастіше близько ${hour[0]}:00, «${top(list.map(x => x.values[0]))[0]}».`) : null,
    list.length ? h('details', {}, h('summary', {}, `Записи (${list.length})`), table(['Коли', 'Що', ''], list.map((x, i) => [x.at.replace('T', ' '), x.values.join(' · '), btn('✕', () => { list.splice(i, 1); commit(); })]).reverse())) : null,
  );
}

function habitCalm() {
  const slips = new Set(state.habit.filter(x => x.values[0] === 'Зрив').map(x => x.at.slice(0, 10)));
  let calm = 0;
  for (let i = 0; i < 7; i++) {
    const d = iso(new Date(Date.now() - i * 864e5));
    if (d >= START && !slips.has(d)) calm++;
  }
  return card(h('b', {}, `Спокійних днів за останні 7: ${calm}`), h('div', {}, h('small', {}, 'Зрив не скасовує прогрес. Потяг минає: 10 хвилин на віджимання, душ або вихід із кімнати. Телефон — не в ліжку. Якщо не відпускає, поговори з психологом.')));
}

const journalView = () => [
  h('h1', {}, 'Журнал'),
  journal('Солодке', state.sweets, [['Що', ['Цукерки / шоколад', 'Випічка', 'Солодкий напій', 'Морозиво', 'Інше']], ['Чому', ['Голод', 'Нудьга', 'Стрес / сум', 'За компанію', 'Після їжі']]], 'Просто фіксуй. За 2 тижні побачиш, у який час і чому тягне.'),
  journal('Звичка', state.habit, [['Результат', ['Був потяг, втримався', 'Зрив']], ['Тригер', ['Нудьга', 'Перед сном', 'Стрес / сум', 'Самотність', 'Контент у телефоні', 'Інше']]], 'Бачиш тільки ти: записи лишаються в цьому браузері.'),
  habitCalm(),
];

function dataView() {
  const file = h('input', { type: 'file', accept: 'application/json', 'aria-label': 'Файл копії' });
  file.onchange = async () => {
    if (!file.files[0] || !confirm('Замінити поточні дані даними з файлу?')) return;
    try { await importAll(await file.files[0].text()); alert('Відновлено.'); render(); }
    catch (e) { alert('Не вдалося: ' + e.message); }
  };
  return [
    h('h1', {}, 'Дані'),
    card(h('h2', {}, 'Резервна копія'), h('small', {}, 'Дані є тільки в цьому браузері. Очистиш історію чи зміниш телефон — вони зникнуть. Раз на 2 тижні зберігай копію. У файлі є фото й журнал, нікому його не надсилай.'),
      row(btn('Зберегти копію', async () => {
        const a = h('a', { href: URL.createObjectURL(new Blob([await exportAll()], { type: 'application/json' })), download: `forma-${today()}.json` });
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, true)),
      row(field('Відновити з копії', file))),
    card(h('h2', {}, 'Правила'), h('ul', {},
      ['Білок щоразу: яйця, курка, риба, сир, бобові.', 'Солодкі напої замінити водою чи чаєм.', 'Половина тарілки — овочі.', 'Сон 7–9 годин.', 'Сидиш — вставай кожні 45–60 хв.', 'Біль у попереку віддає в ногу, є оніміння або гіршає — зупинись і йди до лікаря.'].map(t => h('li', {}, t)))),
  ];
}

const VIEWS = {
  today: ['Сьогодні', todayView],
  plan: ['План', planView],
  progress: ['Прогрес', progressView],
  journal: ['Журнал', journalView],
  data: ['Дані', dataView],
};

render();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
