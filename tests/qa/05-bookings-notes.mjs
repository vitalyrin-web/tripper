// Бронирования и заметки: таблица решений «начало × окончание», классы эквивалентности
// (стоимость, ссылка), каждый выбор типа брони, заметки с автосохранением.
// Usage: node tests/qa/05-bookings-notes.mjs
import { open, boot, finish, check, info, crash, click, realClick, fill, submit, go, sleep, shot, text, texts, count, exists, saved, reload, page, mkTrip } from './lib.mjs';

const nb = (s) => String(s).replace(/\u00a0|\u202f/g, ' ').replace(/\s+/g, ' ').trim();
const state = async () => JSON.parse(await saved());
const bookings = async () => (await state()).trips[0].bookings;
const notes = async () => (await state()).trips[0].notes;
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
const FORM = 'form[data-form="booking"]';
const BK = '#/trip/t_k/bookings';
const N = '#/trip/t_k/notes';
const warnsAboutDates = (arr) => arr.some((x) => /дат|раньше|позже|окончан/i.test(x) && !/сохранена/i.test(x));

async function addBooking(values) {
  await closeModalIfAny();
  await click('[data-action="add-booking"]');
  await sleep(250);
  const f = await fill(FORM, values);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit(FORM);
}
async function cards() {
  const raw = await page.evaluate(`Array.from(document.querySelectorAll('.booking')).map((b) => ({ title: b.querySelector('.name').textContent, meta: b.querySelector('.muted.small').textContent, rows: Array.from(b.querySelectorAll('.b-row')).map((r) => r.textContent), href: b.querySelector('a.btn') ? b.querySelector('a.btn').getAttribute('href') : null }))`);
  return raw.map((c) => ({ title: c.title, meta: nb(c.meta), rows: c.rows.map(nb), href: c.href }));
}
const card = async (title) => (await cards()).find((c) => c.title === title);
const setValue = (selector, v) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'MISSING'; el.focus(); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);

try {
  await open();

  // ===== Бронирования ====================================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_k' })] });
  await go(BK);
  let r = await addBooking({ title: '   ' });
  let toasts = await texts('.toast');
  check('BK-TITLE-1', 'название брони из пробелов отклоняется с сообщением', (await exists(FORM)) && toasts.some((x) => /название брони/i.test(x)), 'тост «Укажите название брони»', JSON.stringify(toasts));
  await sleep(3200);

  // Таблица решений: начало × окончание
  const DT = [
    { start: '', end: '', expect: 'без дат' },
    { start: '2027-03-20T15:00', end: '', expect: 'только начало' },
    { start: '2027-03-20T15:00', end: '2027-03-22T11:00', expect: 'окончание позже начала' },
    { start: '2027-03-20T15:00', end: '2027-03-20T15:00', expect: 'совпадают' },
    { start: '2027-03-20T15:00', end: '2027-03-19T11:00', expect: 'окончание раньше начала', invalid: true },
    { start: '', end: '2027-03-22T11:00', expect: 'только окончание' }
  ];
  for (const [i, c] of DT.entries()) {
    const title = 'Бронь ' + (i + 1);
    r = await addBooking({ title, start: c.start, end: c.end });
    await sleep(900);
    const cs = await card(title);
    if (c.invalid) {
      check('BK-DT-' + (i + 1), `бронь: ${c.expect} — форма сообщает об ошибке`, !r.submitted || warnsAboutDates(await texts('.toast')), 'предупреждение о противоречии дат', `submitted=${r.submitted} meta="${cs ? cs.meta : ''}"`);
    } else {
      // Тире перед окончанием допустимо только после начала («тип · начало — окончание»);
      // если начала нет, «тип — окончание» — висячее тире. Разделитель «·» должен быть ровно тогда, когда начало задано.
      const meta = cs ? cs.meta : '';
      const dangling = meta.includes(' — ') && !meta.includes(' · ');
      check('BK-DT-' + (i + 1), `бронь: ${c.expect} — сохраняется, даты показаны аккуратно`, r.submitted && !!cs && !dangling && meta.includes(' · ') === !!c.start, `«${c.expect}» без висячего тире`, meta || 'нет карточки');
    }
  }

  // Стоимость
  r = await addBooking({ title: 'Стоимость 0', cost: '0', start: '2027-03-20T10:00' });
  let cs = await card('Стоимость 0');
  check('BK-COST-0', 'стоимость 0 сохраняется и не показывается', r.submitted && !!cs && !cs.rows.some((x) => /₽/.test(x)), 'без строки стоимости', JSON.stringify(cs && cs.rows));
  r = await addBooking({ title: 'Стоимость -1', cost: '-1', start: '2027-03-20T10:00' });
  check('BK-COST-neg', 'отрицательная стоимость не отправляется', !r.submitted && r.invalid.some((x) => /cost/.test(x)), 'сообщение «должно быть не меньше 0»', JSON.stringify(r));
  await closeModalIfAny();
  r = await addBooking({ title: 'Стоимость 7.5', cost: '7.5', start: '2027-03-20T10:00' });
  check('BK-COST-frac', 'дробная стоимость брони 7,5', r.submitted && (await card('Стоимость 7.5'))?.rows.some(x => x.includes('7,5 ₽')), '7,5 ₽', JSON.stringify(await card('Стоимость 7.5')));
  await closeModalIfAny();
  r = await addBooking({ title: 'Стоимость 42000', cost: '42000', start: '2027-03-20T10:00' });
  cs = await card('Стоимость 42000');
  check('BK-COST-1', 'стоимость показывается с валютой поездки', r.submitted && cs && cs.rows.some((x) => /42 000 ₽/.test(x)), '«42 000 ₽»', JSON.stringify(cs && cs.rows));

  // Ссылка
  r = await addBooking({ title: 'Ссылка плохая', url: 'not a url', start: '2027-03-20T10:00' });
  check('BK-URL-1', 'неверный формат ссылки не отправляется', !r.submitted && r.invalid.some((x) => /url/.test(x)), 'сообщение о формате URL', JSON.stringify(r));
  await closeModalIfAny();
  r = await addBooking({ title: 'Ссылка хорошая', url: 'https://example.com/booking', start: '2027-03-20T10:00' });
  cs = await card('Ссылка хорошая');
  check('BK-URL-2', 'корректная ссылка сохраняется и открывается кнопкой', r.submitted && cs && cs.href === 'https://example.com/booking', 'кнопка «Открыть ссылку»', JSON.stringify(cs && cs.href));
  r = await addBooking({ title: 'Ссылка js', url: 'javascript:window.__bkxss=1', start: '2027-03-20T10:00' });
  cs = await card('Ссылка js');
  check('BK-URL-3', 'ссылка со схемой javascript: не принимается', !r.submitted || !cs || !/^javascript:/i.test(cs.href || ''), 'поле отклоняет javascript: (защита от XSS)', `submitted=${r.submitted} href="${cs && cs.href}"`);

  // Каждый выбор типа
  await click('[data-action="add-booking"]');
  await sleep(250);
  const types = await page.evaluate(`Array.from(document.querySelectorAll('${FORM} [name=type] option')).map((o) => ({ v: o.value, t: o.textContent }))`);
  await closeModalIfAny();
  for (const [i, ty] of types.entries()) {
    const title = 'Тип ' + ty.v;
    r = await addBooking({ title, type: ty.v, start: '2027-04-' + String(i + 1).padStart(2, '0') + 'T10:00' });
    await sleep(800);
    const c = await card(title);
    check('BK-TYPE-' + ty.v, `тип «${ty.t}»: сохраняется и подписывается`, r.submitted && !!c && c.meta.includes(ty.t), `«${ty.t}»`, c ? c.meta : 'нет карточки');
  }
  info('BK-SORT-1', 'порядок карточек (по дате начала)', (await cards()).map((c) => c.title).join(' → '));

  // Редактирование и удаление
  await page.evaluate(`Array.from(document.querySelectorAll('.booking')).find((b) => b.querySelector('.name').textContent === 'Бронь 1').querySelector('[data-action="edit-booking"]').click()`);
  await sleep(250);
  await fill(FORM, { title: 'Бронь 1 (правка)', confirmation: 'XYZ-999' });
  r = await submit(FORM);
  await sleep(900);
  cs = await card('Бронь 1 (правка)');
  check('BK-EDIT-1', 'редактирование брони сохраняет название и код', r.submitted && cs && cs.rows.some((x) => /XYZ-999/.test(x)), 'карточка с кодом XYZ-999', JSON.stringify(cs && cs.rows));
  const n0 = (await bookings()).length;
  await page.evaluate(`Array.from(document.querySelectorAll('.booking')).find((b) => b.querySelector('.name').textContent === 'Бронь 1 (правка)').querySelector('[data-action="delete-booking"]').click()`);
  await sleep(250);
  await click('[data-action="close-modal"]');
  await sleep(1000);
  check('BK-DEL-1', 'удаление брони → «Отмена»: бронь остаётся', (await bookings()).length === n0, `${n0} броней`, `${(await bookings()).length}`);
  await page.evaluate(`Array.from(document.querySelectorAll('.booking')).find((b) => b.querySelector('.name').textContent === 'Бронь 1 (правка)').querySelector('[data-action="delete-booking"]').click()`);
  await sleep(250);
  await click('[data-action="confirm-yes"]');
  await sleep(1000);
  check('BK-DEL-2', 'удаление брони → «Удалить»: бронь удалена', (await bookings()).length === n0 - 1, `${n0 - 1} броней`, `${(await bookings()).length}`);

  // «на карте»: бронь с координатами (настоящий клик мышью)
  await boot({ version: 1, trips: [mkTrip({ id: 't_k', bookings: [{ id: 'b1', type: 'hotel', title: 'Отель', start: '2027-03-20T15:00', end: '2027-03-22T11:00', address: 'Сибуя, Токио', lat: 35.6585, lng: 139.7005, confirmation: '', url: '', cost: null, currency: 'RUB', notes: '' }] })] });
  await go(BK);
  const rc = await realClick('[data-action="show-booking-on-map"]');
  await sleep(2500);
  const afterMap = { hash: await page.evaluate('location.hash'), map: await exists('#map .leaflet-tile-pane'), home: await exists('.hero'), popup: await count('#map .leaflet-popup') };
  check('BK-MAP-1', 'ссылка «на карте» открывает карту с бронью', rc === 'ok' && /\/map$/.test(afterMap.hash) && afterMap.map && !afterMap.home, 'открыта вкладка «Карта»', JSON.stringify(afterMap));
  await shot('05-booking-on-map');

  // ===== Заметки =========================================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_k' })] });
  await go(N);
  check('NT-EMPTY', 'без заметок — приглашение создать первую', (await count('.note')) === 0 && /Записывайте сюда/.test(await text('main .card.empty')), '«Записывайте сюда идеи…»', nb(await text('main .card.empty')));
  for (let i = 0; i < 3; i++) { await click('[data-action="add-note"]'); await sleep(400); }
  await sleep(1200);
  let ns = await notes();
  check('NT-EMPTY-ACC', 'три нажатия «Новая заметка» без текста не оставляют три пустые заметки', ns.filter((n) => !n.title && !n.text).length <= 1, 'пустые заметки не накапливаются (или удаляются сами)', `сохранено пустых заметок: ${ns.filter((n) => !n.title && !n.text).length} из ${ns.length}`);
  const firstId = ns[0].id;
  await setValue(`[data-input="note-title"][data-id="${firstId}"]`, 'Идеи <b>&</b>');
  await setValue(`[data-input="note-text"][data-id="${firstId}"]`, 'Сходить в онсэн 🌸\nи на рынок');
  await sleep(1400);
  ns = await notes();
  const inj = await page.evaluate(`!!document.querySelector('.note .note-head b, .note .note-text b')`);
  check('NT-SAVE-1', 'текст и заголовок заметки автосохраняются, HTML выводится как текст', ns[0].title === 'Идеи <b>&</b>' && ns[0].text === 'Сходить в онсэн 🌸\nи на рынок' && !inj, 'сохранено дословно, тегов в DOM нет', JSON.stringify(ns[0]));
  const focused = await page.evaluate(`document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.input : null`);
  check('NT-FOCUS', 'при вводе поле не теряет фокус (нет перерисовки)', focused === 'note-text', 'фокус остаётся в заметке', `activeElement: ${focused}`);
  await reload();
  await go(N);
  const persistedText = await page.evaluate(`document.querySelector('.note-text').value`);
  check('NT-SAVE-2', 'заметка сохраняется между перезагрузками', persistedText === 'Сходить в онсэн 🌸\nи на рынок', 'текст на месте', JSON.stringify(persistedText));
  await shot('05-notes');

  // Ввели текст и сразу ушли с вкладки (быстрее автосохранения)
  await setValue(`[data-input="note-text"][data-id="${firstId}"]`, 'быстрый ввод перед уходом');
  await go('#/trip/t_k/budget');
  await go(N);
  const kept = await page.evaluate(`document.querySelector('.note-text').value`);
  check('NT-FAST-NAV', 'текст, введённый за <0,7 с до перехода, не теряется', kept === 'быстрый ввод перед уходом', 'текст на месте', JSON.stringify(kept));

  // Длинная заметка
  const longText = 'Строка заметки. '.repeat(300);
  await setValue(`[data-input="note-text"][data-id="${firstId}"]`, longText);
  await sleep(1400);
  ns = await notes();
  check('NT-LONG', 'заметка в 4500 символов сохраняется целиком', ns[0].text.length === longText.length, `${longText.length} символов`, `${ns[0].text.length} символов`);

  // Три реальные заметки вместо трёх нажатий по пустой форме.
  for (const title of ['Вторая', 'Третья']) {
    await click('[data-action="add-note"]');
    await setValue('.note-title', title);
  }
  await reload();
  ns = await notes();
  check('NT-FLUSH', 'перезагрузка сразу после ввода сохраняет новые заметки', ns.map(n => n.title).join() === 'Третья,Вторая,Идеи <b>&</b>', 'три заголовка в хранилище', ns.map(n => n.title).join());
  // Удаление
  await click('.note [data-action="delete-note"]');
  await sleep(250);
  await click('[data-action="close-modal"]');
  await sleep(1000);
  check('NT-DEL-1', 'удаление заметки → «Отмена»: заметка остаётся', (await notes()).length === 3, '3 заметки', `${(await notes()).length}`);
  await click('.note [data-action="delete-note"]');
  await sleep(250);
  await click('[data-action="confirm-yes"]');
  await sleep(1000);
  check('NT-DEL-2', 'удаление заметки → «Удалить»: заметка удалена', (await notes()).length === 2, '2 заметки', `${(await notes()).length}`);
} catch (e) { crash('BN-99', 'bookings/notes suite', e); }

await finish('05-bookings-notes');
