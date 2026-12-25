// Безопасность: внедрение разметки через импорт (id, цвет), ссылки javascript:, экранирование пользовательского текста.
// Usage: node tests/qa/08-security.mjs
import { open, boot, finish, check, info, crash, click, realClick, go, sleep, shot, texts, count, exists, page, mkTrip } from './lib.mjs';

async function importJson(content, fileName = 'tripper.json') {
  return page.evaluate(`(async () => {
    // Перед заменой приложение скачивает резервную копию: перехватываем скачивание, чтобы не писать файлы на диск.
    window.__downloads = [];
    const origClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (blob) => { window.__export = { blob, name: null }; return 'blob:captured'; };
    HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__export.name = this.download; window.__downloads.push(window.__export); return; } return origClick.call(this); };
    const input = document.querySelector('#import-file');
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(fileName)}, { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const confirm = document.querySelector('[data-action="confirm-yes"]');
    if (!confirm) throw new Error('Нет подтверждения импорта');
    confirm.click();
    await new Promise((r) => setTimeout(r, 500));
    if (!document.querySelector('.trip-card') || !Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('Импортировано'))) throw new Error('Импорт не завершился');
    return { toasts: Array.from(document.querySelectorAll('.toast')).map((e) => e.textContent), downloads: window.__downloads.map((d) => d.name) };
  })()`);
}
const markers = () => page.evaluate(`({ color: window.__xssColor || 0, id: window.__xssId || 0, place: window.__xssPlace || 0, note: window.__xssNote || 0 })`);
const base = (o) => Object.assign({ start: '2027-03-20', end: '2027-03-22', places: [], expenses: [], checklists: [], bookings: [], notes: [] }, o);

try {
  await open();

  // ===== Контроль: обычный пользовательский текст экранируется =================
  const evil = '<img src=x onerror="window.__xssNote=1"><script>window.__xssNote=2</script>';
  await boot({ version: 1, trips: [mkTrip({ id: 't_s', name: 'XSS ' + evil, destination: evil, notes: [{ id: 'n1', title: evil, text: evil }], bookings: [{ id: 'b1', type: 'hotel', title: evil, start: '', end: '', address: evil, lat: null, lng: null, confirmation: evil, url: '', cost: null, currency: 'RUB', notes: evil }], places: [{ id: 'p1', name: evil, address: evil, notes: evil, lat: 35.7, lng: 139.7, category: 'sight', day: 0, time: '', cost: null, url: '', order: 0 }] })] });
  const m0 = await markers();
  const tags0 = await page.evaluate(`document.querySelectorAll('.trip-card img, .trip-card script').length`);
  await go('#/trip/t_s/itinerary'); await sleep(300);
  const tags1 = await page.evaluate(`document.querySelectorAll('.item img, .item script').length`);
  await go('#/trip/t_s/bookings'); await sleep(300);
  const tags2 = await page.evaluate(`document.querySelectorAll('.booking img, .booking script').length`);
  await go('#/trip/t_s/notes'); await sleep(300);
  const tags3 = await page.evaluate(`document.querySelectorAll('.note img, .note script').length`);
  check('SEC-0', 'HTML в названиях, адресах, заметках, бронях выводится как текст', m0.note === 0 && tags0 + tags1 + tags2 + tags3 === 0, 'скрипт не выполняется, тегов нет', `markers=${JSON.stringify(m0)} тегов: ${tags0 + tags1 + tags2 + tags3}`);

  // ===== Внедрение через поле «цвет обложки» в импортированном файле ===========
  await boot({ version: 1, trips: [mkTrip({ id: 't_clean' })] });
  await importJson(JSON.stringify({ trips: [base({ id: 'x1', name: 'Поездка из чужого файла', color: '#fff"><img src=x onerror="window.__xssColor=1">' })] }));
  const m1 = await markers();
  check('SEC-1', 'импорт JSON не даёт выполнить скрипт через поле color', m1.color === 0, 'скрипт из файла не выполняется', m1.color ? `ВЫПОЛНИЛСЯ (window.__xssColor=${m1.color})` : 'не выполнился');
  if (m1.color) await shot('08-xss-color');

  // ===== Внедрение через id поездки / места ===============================
  await importJson(JSON.stringify({ trips: [base({ id: '"><img src=x onerror="window.__xssId=1">', name: 'Поездка с id-ссылкой' })] }));
  const m2 = await markers();
  check('SEC-2', 'импорт JSON не даёт выполнить скрипт через id поездки', m2.id === 0, 'скрипт из файла не выполняется', m2.id ? `ВЫПОЛНИЛСЯ (window.__xssId=${m2.id})` : 'не выполнился');
  await importJson(JSON.stringify({ trips: [base({ id: 'x3', name: 'Поездка с местом', places: [{ id: '"><img src=x onerror="window.__xssPlace=1">', name: 'Место', day: 0, lat: 35.7, lng: 139.7, order: 0 }] })] }));
  await go('#/trip/x3/itinerary');
  await sleep(500);
  const m3 = await markers();
  check('SEC-3', 'импорт JSON не даёт выполнить скрипт через id места', m3.place === 0, 'скрипт из файла не выполняется', m3.place ? `ВЫПОЛНИЛСЯ (window.__xssPlace=${m3.place})` : 'не выполнился');
  if (m3.place) await shot('08-xss-place');

  // ===== Ссылка javascript: в брони ======================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_s' })] });
  await go('#/trip/t_s/bookings');
  await click('[data-action="add-booking"]');
  await sleep(300);
  await page.evaluate(`(() => { const f = document.querySelector('form[data-form="booking"]'); f.elements.title.value = 'Бронь со странной ссылкой'; f.elements.url.value = 'javascript:alert(document.domain)'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const urlValid = await page.evaluate(`document.querySelector('form[data-form="booking"] [name=url]').checkValidity()`);
  await page.evaluate(`document.querySelector('form[data-form="booking"]').requestSubmit()`);
  await sleep(900);
  const href = await page.evaluate(`document.querySelector('.booking a.btn') ? document.querySelector('.booking a.btn').getAttribute('href') : null`);
  check('SEC-4', 'поле «Ссылка» отклоняет javascript:-адреса', !urlValid || href == null || !/^javascript:/i.test(href), 'сообщение о недопустимой ссылке', `checkValidity=${urlValid} href="${href}"`);
  const rel = await page.evaluate(`Array.from(document.querySelectorAll('.booking a.btn, .menu a[target=_blank]')).map((a) => a.rel)`);
  info('SEC-5', 'rel у внешних ссылок', JSON.stringify(rel));
  await shot('08-javascript-url');

  // ===== Вложенные сущности: враждебные id, перечисления, числа и даты ============
  // id вставляются в разметку без esc() (значит, проверяются в normalize()); категория «constructor»
  // без проверки доставала бы прототип объекта и печатала «undefined».
  await boot({ version: 1, trips: [mkTrip({ id: 't_s' })] });
  const badId = (n) => `"><img src=x onerror="window.__x=${n}">`;
  const imp6 = await importJson(JSON.stringify({ trips: [{
    id: 't_e', name: 'Враждебный файл', color: '#fff"><img src=x onerror="window.__x=100">', emoji: '<img src=x onerror="window.__x=101">', currency: 'javascript:', start: '2027-03-20', end: '2027-03-21',
    places: [{ id: badId(1), name: 'P', day: 0, lat: 35.7, lng: 139.7, category: 'constructor', url: 'javascript:alert(1)', cost: 'abc', currency: 'US$', order: 'x', time: { a: 1 } }],
    expenses: [{ id: badId(2), name: 'E', amount: 'abc', category: 'constructor', currency: 'US$', split: 'abc', date: 'garbage' }],
    checklists: [{ id: badId(3), name: 'C', items: [{ id: badId(4), text: 'I', done: 'yes' }] }],
    bookings: [{ id: badId(5), type: 'constructor', title: 'B', start: 'garbage', end: '2027-03-22T11:00', url: 'javascript:alert(1)', cost: 'abc' }],
    notes: [{ id: badId(6), title: badId(7), text: '<script>window.__x=8</script>' }]
  }] }));
  const bad = [];
  for (const tab of ['itinerary', 'budget', 'packing', 'bookings', 'notes', 'map']) {
    await go('#/trip/t_e/' + tab); await sleep(tab === 'map' ? 3000 : 400);
    const m = await page.evaluate(`({ x: window.__x || 0, tags: document.querySelectorAll('#app img[src="x"], #app script').length, junk: /undefined|NaN|\\[object Object\\]/.test(document.body.innerText) })`);
    if (m.x || m.tags || m.junk) bad.push(tab + ':' + JSON.stringify(m));
  }
  const saved = JSON.parse(await page.evaluate(`localStorage.getItem('tripper.v1')`));
  const hostile = saved.trips[0];
  const ids = [hostile, ...hostile.places, ...hostile.expenses, ...hostile.checklists, ...hostile.checklists[0].items, ...hostile.bookings, ...hostile.notes].map((o) => o.id);
  check('SEC-6', 'враждебные id и типы полей во вложенных сущностях нейтрализуются при импорте', bad.length === 0 && ids.every((id) => /^[a-zA-Z0-9_-]+$/.test(id)) && hostile.color === '#3f52e3' && hostile.places[0].category === 'other' && hostile.places[0].cost === null && hostile.places[0].url === '' && hostile.bookings[0].type === 'other' && hostile.bookings[0].start === '' && hostile.expenses[0].amount === 0 && imp6.downloads.length === 1 && /^tripper-backup-\d{4}-\d{2}-\d{2}\.json$/.test(imp6.downloads[0]), 'скрипт не выполняется, в интерфейсе нет «undefined», все поля приведены к норме; прежние поездки ушли в резервную копию', `${bad.join(' || ') || 'чисто'}; ids=${ids.join(',')}; downloads=${imp6.downloads.join(',')}`);
} catch (e) { crash('SEC-99', 'security suite', e); }

await finish('08-security');
