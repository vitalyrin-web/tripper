// Поездка (создание / настройки / удаление / дублирование).
// Методы: классы эквивалентности (название, бюджет), таблица решений (конец × начало),
// граничные значения (длительность поездки 119/120/121, бюджет 0/1, год даты).
// Usage: node tests/qa/01-trip.mjs
import { open, boot, finish, check, info, crash, click, fill, submit, go, sleep, shot, text, texts, count, exists, saved, reload, page, mkTrip, mkPlace } from './lib.mjs';

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (startIso, n) => { const d = new Date(startIso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const state = async () => JSON.parse(await saved());
const lastTrip = async () => { const s = await state(); return s.trips[s.trips.length - 1]; };
const modalOpen = () => exists('form[data-form="trip"]');
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);

async function newTrip(values) {
  await closeModalIfAny();
  await go('#/');
  await click('[data-action="new-trip"]');
  await sleep(250);
  const f = await fill('form[data-form="trip"]', values);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit('form[data-form="trip"]');
}
async function editTrip(values) {
  await closeModalIfAny();
  await click('[data-action="edit-trip"]');
  await sleep(250);
  const f = await fill('form[data-form="trip"]', values);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit('form[data-form="trip"]');
}
const daysShown = () => page.evaluate(`document.querySelectorAll('.day').length - 1`); // without «Идеи»

try {
  await open();
  await boot(null);

  // --- Название: классы эквивалентности ---------------------------------
  let r = await newTrip({ name: '   ', start: '2027-05-01', end: '2027-05-03' });
  let toasts = await texts('.toast');
  check('TR-NAME-1', 'название из одних пробелов отклоняется с сообщением', (await modalOpen()) && toasts.some((x) => /название поездки/i.test(x)) && !/поездка создана/i.test(toasts.join(' ')), 'сообщение «Укажите название поездки», форма остаётся открытой', `toasts=${JSON.stringify(toasts)}`);
  await sleep(3200); // let the toast expire so later assertions see only their own toasts

  r = await newTrip({ name: '  Грузия, лето  ', start: '2027-05-01', end: '2027-05-03' });
  const t1 = await lastTrip();
  check('TR-NAME-2', 'название обрезается по краям и сохраняется', r.submitted && t1.name === 'Грузия, лето', 'name = «Грузия, лето»', `submitted=${r.submitted} name="${t1.name}"`);

  r = await newTrip({ name: '<b>&"\'`</b> трава', start: '2027-05-01', end: '2027-05-03' });
  const t2 = await lastTrip();
  const heroHtml = await page.evaluate(`document.querySelector('.trip-hero h1').innerHTML`);
  check('TR-NAME-3', 'HTML-символы в названии выводятся как текст', r.submitted && t2.name === '<b>&"\'`</b> трава' && !/<b>/.test(heroHtml), 'название показано буквально, тегов <b> в DOM нет', `name="${t2.name}" h1.innerHTML="${heroHtml}"`);

  const long = 'О'.repeat(400);
  r = await newTrip({ name: long, start: '2027-05-01', end: '2027-05-03' });
  const overflow = await page.evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
  check('TR-NAME-4', 'название в 400 символов сохраняется и не ломает раскладку', r.submitted && !overflow, 'нет горизонтальной прокрутки', `submitted=${r.submitted} overflowX=${overflow}`);
  await shot('01-trip-long-name');
  info('TR-NAME-5', 'ограничения на длину названия', r.submitted ? 'нет (сохранено ' + (await lastTrip()).name.length + ' символов)' : 'есть');

  // --- Обязательное поле «Начало» ---------------------------------------
  await go('#/');
  await click('[data-action="new-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { name: 'Без даты', start: '' });
  r = await submit('form[data-form="trip"]');
  check('TR-START-1', 'пустая дата начала не отправляется', !r.submitted && /start/.test(r.invalid.join()), 'сообщение обязательного поля у «Начало»', JSON.stringify(r));
  await closeModalIfAny();
  await sleep(200);

  // --- Таблица решений: конец × начало (start = 2027-03-20) ---------------
  const DT = [
    { end: '', days: 1, note: 'конец не заполнен' },
    { end: '2027-03-20', days: 1, note: 'конец = начало' },
    { end: '2027-03-22', days: 3, note: 'конец > начало' },
    { end: '2027-03-17', days: null, note: 'конец < начало' }
  ];
  for (const [i, c] of DT.entries()) {
    r = await newTrip({ name: 'Решение ' + (i + 1), start: '2027-03-20', end: c.end });
    const t = await lastTrip();
    const shown = await daysShown();
    const toasts = await texts('.toast');
    if (c.days == null) {
      // Ожидание: пользователь узнаёт, что даты противоречат друг другу.
      check('TR-DT-' + (i + 1), c.note + ': форма сообщает об ошибке', !r.submitted || toasts.some((x) => /дат|раньше|позже|конец/i.test(x) && !/создана/i.test(x)), 'предупреждение о противоречии дат', `submitted=${r.submitted} stored end="${t.end}" days=${shown} toasts=${JSON.stringify(toasts)}`);
    } else {
      check('TR-DT-' + (i + 1), `${c.note}: ${c.days} дн.`, r.submitted && shown === c.days, `${c.days} день(дня) в маршруте`, `submitted=${r.submitted} stored end="${t.end}" days=${shown}`);
    }
  }

  // --- Граничные значения: длительность ----------------------------------
  for (const d of [2, 119, 120, 121, 180]) {
    r = await newTrip({ name: 'Длительность ' + d, start: '2027-03-20', end: addDays('2027-03-20', d - 1) });
    const shown = await daysShown();
    const t = await lastTrip();
    check('TR-DUR-' + d, `поездка на ${d} дн.: показаны все дни`, r.submitted && shown === d, `${d} дней в маршруте`, `days=${shown} stored=${t.start}..${t.end}`);
  }
  // Предел длительности (3660 дней в приложении) не должен обрезать поездку молча: либо отказ, либо сообщение.
  r = await newTrip({ name: 'Слишком длинная', start: '2027-03-20', end: addDays('2027-03-20', 3660) });
  const tooLongToasts = await texts('.toast');
  check('TR-DUR-MAX', 'поездка длиннее предела (3661 день) не сохраняется молча обрезанной', (!(await state()).trips.some((t) => t.name === 'Слишком длинная')) && tooLongToasts.some((x) => /3660/.test(x)), 'сообщение о пределе в 3660 дней', `toasts=${JSON.stringify(tooLongToasts)}`);
  await closeModalIfAny();

  // --- Граничные значения: год даты --------------------------------------
  for (const [y, label] of [['0050', 'год 0050'], ['0999', 'год 0999'], ['1000', 'год 1000'], ['10000', 'год 10000']]) {
    r = await newTrip({ name: 'Год ' + y, start: `${y}-01-01`, end: `${y}-01-03` });
    const t = await lastTrip();
    const hero = await text('.trip-hero .dest');
    check('TR-YEAR-' + y, label + ' сохраняется и отображается без сдвига', t.start === y + '-01-01' && hero.endsWith(' ' + y) && (await daysShown()) === 3, '3 дня в ' + y + ' году', `${t.start}..${t.end} → «${hero.trim()}»`);
  }

  // --- Бюджет: классы эквивалентности ------------------------------------
  await go('#/');
  await click('[data-action="new-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { name: 'Бюджет -5', start: '2027-05-01', end: '2027-05-02', budget: '-5' });
  r = await submit('form[data-form="trip"]');
  check('TR-BUD-1', 'отрицательный бюджет не отправляется', !r.submitted && /budget/.test(r.invalid.join()), 'сообщение «Значение должно быть больше или равно 0»', JSON.stringify(r));
  await closeModalIfAny();
  await sleep(200);
  r = await newTrip({ name: 'Бюджет 0', start: '2027-05-01', end: '2027-05-02', budget: '0' });
  let t = await lastTrip();
  await go('#/trip/' + t.id + '/budget');
  const hint0 = await text('.budget-grid .card.pad');
  check('TR-BUD-2', 'бюджет 0 трактуется как «не задан»', t.budget === 0 && /не задан/.test(hint0), 'бюджет 0 — либо предупреждение, либо «не задан»', `stored=${JSON.stringify(t.budget)} text="${hint0.trim().slice(0, 80)}"`);
  await go('#/');
  // Дробная часть бюджета сохраняется с той же точностью, что и у расходов.
  r = await newTrip({ name: 'Бюджет дробный', start: '2027-05-01', end: '2027-05-02', budget: '15000.50', currency: 'JPY' });
  check('TR-BUD-3a', 'дробный бюджет 15000.50', r.submitted && (await lastTrip()).budget === 15000.5, '15000.5', JSON.stringify(r));
  await closeModalIfAny();
  await sleep(200);
  r = await newTrip({ name: 'Бюджет 15000', start: '2027-05-01', end: '2027-05-02', budget: '15000', currency: 'JPY' });
  t = await lastTrip();
  await go('#/trip/' + t.id + '/budget');
  const hint1 = (await text('.budget-grid .card.pad')).replace(/\u00a0|\u202f/g, ' ');
  check('TR-BUD-3', 'бюджет 15 000 и валюта JPY сохраняются', r.submitted && t.budget === 15000 && t.currency === 'JPY' && /15 000 ¥/.test(hint1), '«бюджет 15 000 ¥»', `stored=${t.budget} ${t.currency} text="${hint1.replace(/\s+/g, ' ').trim().slice(0, 90)}"`);
  await go('#/');
  r = await newTrip({ name: 'Бюджет 1e15', start: '2027-05-01', end: '2027-05-02', budget: '1e15', currency: 'USD' });
  t = await lastTrip();
  await go('#/trip/' + t.id + '/budget');
  const hint2 = (await text('.budget-grid .card.pad')).replace(/\u00a0|\u202f/g, ' ');
  check('TR-BUD-4', 'бюджет 1e15 сохраняется и читаемо показывается', r.submitted && t.budget === 1e15 && /1 000 000 000 000 000 \$$/.test(hint2.trim()) && !/NaN|undefined|Infinity/.test(hint2), '«остаток 1 000 000 000 000 000 $»', `stored=${t.budget} text="${hint2.replace(/\s+/g, ' ').trim().slice(0, 110)}"`);

  // --- Цвет и эмодзи: каждый выбор (each choice) -------------------------
  r = await newTrip({ name: 'Цвет и эмодзи', start: '2027-05-01', end: '2027-05-02' });
  t = await lastTrip();
  await click('[data-action="edit-trip"]');
  await sleep(250);
  const colors = await page.evaluate(`Array.from(document.querySelectorAll('.swatch')).map((b) => b.dataset.color)`);
  const emojis = await page.evaluate(`Array.from(document.querySelectorAll('.emoji')).map((b) => b.dataset.emoji)`);
  for (const c of colors) {
    for (const e of emojis) {
      await click(`.swatch[data-color="${c}"]`);
      await click(`.emoji[data-emoji="${e}"]`);
    }
  }
  await click(`.swatch[data-color="${colors[colors.length - 1]}"]`);
  await click(`.emoji[data-emoji="${emojis[emojis.length - 1]}"]`);
  const picked = await page.evaluate(`({ color: document.querySelector('form[data-form="trip"] [name=color]').value, emoji: document.querySelector('form[data-form="trip"] [name=emoji]').value, selSw: document.querySelectorAll('.swatch.sel').length, selEm: document.querySelectorAll('.emoji.sel').length })`);
  check('TR-LOOK-1', 'выбор цвета и эмодзи: 6 цветов × 10 эмодзи, выделен один', picked.color === colors[colors.length - 1] && picked.emoji === emojis[emojis.length - 1] && picked.selSw === 1 && picked.selEm === 1, 'последний выбор выделен, скрытые поля обновлены', JSON.stringify(picked));
  r = await submit('form[data-form="trip"]');
  t = await state();
  const tt = t.trips.find((x) => x.name === 'Цвет и эмодзи');
  const coverBg = await page.evaluate(`document.querySelector('.trip-hero .cover').getAttribute('style')`);
  check('TR-LOOK-2', 'выбранные цвет и эмодзи сохраняются и рисуются', r.submitted && tt.color === colors[colors.length - 1] && tt.emoji === emojis[emojis.length - 1] && coverBg.includes(colors[colors.length - 1]), 'цвет обложки = выбранному', `stored=${tt.color} ${tt.emoji} style="${coverBg}"`);
  await shot('01-trip-look');

  // --- Смена настроек существующей поездки ------------------------------
  r = await editTrip({ name: 'Грузия, лето (переименована)', destination: 'Батуми, Грузия' });
  const crumb = await text('.crumb');
  check('TR-EDIT-1', 'переименование обновляет заголовок и «хлебную крошку»', r.submitted && /переименована/.test(crumb) && /переименована/.test(await text('.trip-hero h1')), 'новое название в шапке', `crumb="${crumb}"`);

  // --- Удаление: таблица решений (отмена / подтверждение) ----------------
  const n0 = (await state()).trips.length;
  await click('[data-action="delete-trip"]');
  await sleep(250);
  await click('[data-action="close-modal"]');
  await sleep(900);
  let nCancel = (await state()).trips.length;
  check('TR-DEL-1', 'удаление → «Отмена»: поездка остаётся', nCancel === n0 && (await exists('.trip-hero')), `${n0} поездок`, `${nCancel} поездок`);
  await click('[data-action="delete-trip"]');
  await sleep(250);
  await click('[data-action="confirm-yes"]');
  await sleep(900);
  const nYes = (await state()).trips.length;
  const onHome = await exists('.hero');
  check('TR-DEL-2', 'удаление → «Удалить»: поездка удалена, открыта главная', nYes === n0 - 1 && onHome, `${n0 - 1} поездок, главная`, `${nYes} поездок, home=${onHome} hash="${await page.evaluate('location.hash')}"`);
  await go('#/');
  await sleep(300);

  // --- Дублирование ------------------------------------------------------
  const src = mkTrip({ id: 't_dup', name: 'Оригинал', budget: 5000, places: [mkPlace(1), mkPlace(2)], expenses: [{ id: 'e1', name: 'Билет', category: 'flight', amount: 100, currency: 'RUB', date: '2027-03-20', paidBy: '', split: 1, note: '' }], checklists: [{ id: 'c1', name: 'Список', items: [{ id: 'i1', text: 'Пункт', done: true }] }], bookings: [{ id: 'b1', type: 'hotel', title: 'Отель', start: '2027-03-20T15:00', end: '', address: '', lat: null, lng: null, confirmation: '', url: '', cost: 1, currency: 'RUB', notes: '' }], notes: [{ id: 'n1', title: 'Заметка', text: 'текст' }] });
  await boot({ version: 1, trips: [src] });
  await click('.trip-card');
  await sleep(400);
  await click('[data-action="toggle-menu"]');
  await sleep(150);
  await click('[data-action="duplicate-trip"]');
  await sleep(900);
  const st = await state();
  const copy = st.trips.find((x) => x.name === 'Оригинал (копия)');
  const idsOf = (o) => [o.id, ...o.places.map((p) => p.id), ...o.expenses.map((p) => p.id), ...o.checklists.map((p) => p.id), ...o.checklists.flatMap((c) => c.items.map((i) => i.id)), ...o.bookings.map((p) => p.id), ...o.notes.map((p) => p.id)];
  const all = idsOf(st.trips[0]).concat(idsOf(copy || { places: [], expenses: [], checklists: [], bookings: [], notes: [] }));
  check('TR-DUP-1', 'дубликат создаётся со всеми данными и новыми id', st.trips.length === 2 && !!copy && copy.places.length === 2 && new Set(all).size === all.length && copy.budget === 5000, '2 поездки, все id уникальны', `trips=${st.trips.length} unique=${new Set(all).size}/${all.length}`);
  check('TR-DUP-2', 'после дублирования открывается копия', /копия/.test(await text('.trip-hero h1')) && (await page.evaluate('location.hash')).includes(copy.id), 'открыта «Оригинал (копия)»', `h1="${await text('.trip-hero h1')}" hash=${await page.evaluate('location.hash')}`);

  // --- Сокращение поездки: места из исчезнувших дней ---------------------
  await boot({ version: 1, trips: [mkTrip({ id: 't_short', start: '2027-03-20', end: '2027-03-24', places: [mkPlace(1, { day: 0, name: 'Д1' }), mkPlace(2, { day: 2, name: 'Д3' }), mkPlace(3, { day: 4, name: 'Д5' })] })] });
  await go('#/trip/t_short/itinerary');
  const before = await texts('.day .name .linklike');
  await click('[data-action="edit-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { end: '2027-03-21' });
  r = await submit('form[data-form="trip"]');
  await sleep(500);
  const after = await texts('.day .name .linklike');
  const afterDays = await daysShown();
  const toastsShort = await texts('.toast');
  check('TR-SHORT-1', 'при сокращении поездки места за пределами новых дат не теряются', r.submitted && after.length === before.length && afterDays === 2, '3 места на месте (2 дня)', `days=${afterDays} items=${JSON.stringify(after)}`);
  check('TR-SHORT-2', 'пользователь предупреждён, что места выпали из дней', toastsShort.some((x) => /иде|без дня|перенес|выпал/i.test(x)), 'предупреждение о местах за пределами дат', `toasts=${JSON.stringify(toastsShort)}`);
  const ideas = await texts('[data-drop-day=""] .name .linklike');
  info('TR-SHORT-3', 'куда попали места из дней 3 и 5', JSON.stringify(ideas));

  // --- Поездка без дат (может прийти только импортом) --------------------
  await boot({ version: 1, trips: [mkTrip({ id: 't_nodates', start: '', end: '', name: 'Без дат' })] });
  const cardMeta = await page.evaluate(`Array.from(document.querySelector('.trip-card').querySelectorAll('.days-badge,.trip-meta span')).map((e) => e.textContent.trim())`);
  info('TR-NODATE-1', 'карточка поездки без дат', JSON.stringify(cardMeta));
  await click('.trip-card');
  await sleep(400);
  const heroStat = await text('.trip-hero .stats');
  check('TR-NODATE-2', 'поездка без дат: читаемая надпись про дни', !/— дней/.test(cardMeta[0]) && !/— дней/.test(heroStat), '«дней: —» или «сроки не заданы»', `badge="${cardMeta[0]}" stat="${heroStat.trim()}"`);

  // --- Порядок на главной ------------------------------------------------
  // Даты далеки от сегодняшней, чтобы порядок не зависел от того, когда запускают набор.
  await boot({ version: 1, trips: [
    mkTrip({ id: 't_past', name: 'Была', start: '2020-05-10', end: '2020-05-12' }),
    mkTrip({ id: 't_far', name: 'Дальняя', start: '2040-01-10', end: '2040-01-12' }),
    mkTrip({ id: 't_soon', name: 'Ближайшая', start: '2030-01-10', end: '2030-01-12' }),
    mkTrip({ id: 't_none', name: 'Без дат', start: '' }),
    mkTrip({ id: 't_old', name: 'Давняя', start: '2010-03-01', end: '2010-03-09' })
  ] });
  const homeOrder = await texts('.trip-card h3');
  check('TR-SORT-1', 'на главной предстоящие поездки идут от ближайшей, за ними прошедшие — от недавних, без дат — в конце', homeOrder.join('|') === 'Ближайшая|Дальняя|Была|Давняя|Без дат', 'Ближайшая, Дальняя, Была, Давняя, Без дат', homeOrder.join(' | '));
  await shot('01-home-order');
} catch (e) { crash('TR-99', 'trip suite', e); }

await finish('01-trip');
