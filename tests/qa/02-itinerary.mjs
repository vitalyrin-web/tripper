// Маршрут: места (CRUD, классы эквивалентности), порядок (переходы состояний), drag-and-drop,
// перенос между днями, оптимизация дня, связь с датами поездки.
// Usage: node tests/qa/02-itinerary.mjs
import { open, boot, finish, check, info, crash, click, fill, submit, go, sleep, shot, text, texts, count, exists, saved, page, mkTrip, mkPlace, dayNames, dayTimes, drag, item, zone, daySub } from './lib.mjs';

const kmOf = (s) => { const m = String(s).match(/([\d.,]+)\s*км/); return m ? parseFloat(m[1].replace(/\s/g, '').replace(',', '.')) : NaN; };

const state = async () => JSON.parse(await saved());
const places = async () => (await state()).trips[0].places;
const byName = async (n) => (await places()).find((p) => p.name === n);
const IT = '#/trip/t_it/itinerary';
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);

async function addPlace(day, values, formDay) {
  await closeModalIfAny();
  await click(`[data-action="add-place"][data-day="${day}"]`);
  await sleep(250);
  const v = Object.assign({}, values);
  if (formDay !== undefined) v.day = formDay;
  const f = await fill('form[data-form="place"]', v);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit('form[data-form="place"]');
}
async function editPlace(selector, values) {
  await closeModalIfAny();
  await click(selector);
  await sleep(250);
  const f = await fill('form[data-form="place"]', values);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit('form[data-form="place"]');
}
const editBtn = (sel) => `${sel} [data-action="edit-place"]`;

function baseTrip(extra = {}) {
  return mkTrip(Object.assign({ id: 't_it', start: '2027-03-20', end: '2027-03-22', places: [
    mkPlace(1, { name: 'A', day: 0, lat: 35.70, lng: 139.70, time: '10:00' }),
    mkPlace(2, { name: 'B', day: 0, lat: 35.71, lng: 139.71, time: '12:00' }),
    mkPlace(3, { name: 'C', day: 0, lat: 35.72, lng: 139.72, time: '14:00' }),
    mkPlace(4, { name: 'D', day: 1, lat: 35.60, lng: 139.60 }),
    mkPlace(5, { name: 'E', day: 1, lat: null, lng: null }),
    mkPlace(6, { name: 'F', day: null })
  ] }, extra));
}

try {
  await open();

  // ===== Место: классы эквивалентности ==================================
  await boot({ version: 1, trips: [baseTrip()] });
  await go(IT);
  let r = await addPlace('0', { name: '   ', lat: '35.70', lng: '139.70' });
  let toasts = await texts('.toast');
  check('PL-NAME-1', 'название места из пробелов отклоняется с сообщением', (await exists('form[data-form="place"]')) && toasts.some((x) => /название места/i.test(x)), 'тост «Укажите название места», окно открыто', JSON.stringify(toasts));
  await sleep(3200);

  r = await addPlace('0', { name: '  Новый парк  ', lat: '35.705', lng: '139.705', notes: 'заметка' });
  let names = await dayNames(0);
  let p = await byName('Новый парк');
  check('PL-ADD-1', 'место добавляется в конец выбранного дня', r.submitted && !(await exists('form[data-form="place"]')) && names[names.length - 1] === 'Новый парк' && p.name === 'Новый парк' && p.day === 0, 'последним в дне 1, имя без краевых пробелов', `names=${JSON.stringify(names)} stored=${JSON.stringify(p && [p.name, p.day])}`);

  r = await addPlace('', { name: 'Идея новая', lat: '35.70', lng: '139.70' });
  names = await dayNames('ideas');
  check('PL-ADD-2', 'место можно добавить сразу в «Идеи»', r.submitted && names.includes('Идея новая'), 'в блоке «Идеи»', `ideas=${JSON.stringify(names)}`);

  r = await addPlace('1', { name: '<img src=x onerror="window.__xss=1">', address: 'addr <b>x</b>', lat: '35.60', lng: '139.60' });
  const injected = await page.evaluate(`!!document.querySelector('.item .name img, .item .addr b') || window.__xss`);
  check('PL-NAME-2', 'HTML в названии и адресе места выводится как текст', r.submitted && !injected, 'символы показаны буквально, тегов нет', `injected=${injected}`);

  // Стоимость входа
  const costCases = [
    { v: '0', expect: 'не показывается', stored: 0, shown: null },
    { v: '500.5', expect: '500,5 ₽', stored: 500.5, shown: '500,5' },
    { v: '1e3', expect: '1 000 ₽', stored: 1000, shown: '1 000' },
    { v: '-1', expect: 'блокируется (min=0)', stored: null, shown: null, blocked: true },
    { v: '99999999999', expect: '99 999 999 999 ₽', stored: 99999999999, shown: '99 999 999 999' }
  ];
  for (const [i, c] of costCases.entries()) {
    r = await addPlace('1', { name: 'Стоимость ' + i, cost: c.v, lat: '35.60', lng: '139.60' });
    if (c.blocked) {
      const msg = r.invalid.filter((x) => /cost/.test(x)).join('; ');
      check('PL-COST-' + i, `стоимость ${c.v}: ${c.expect}`, !r.submitted && !!msg, 'сообщение о недопустимом значении', JSON.stringify(r));
      await closeModalIfAny();
    } else {
      p = await byName('Стоимость ' + i);
      const shown = await page.evaluate(`(Array.from(document.querySelectorAll('.item')).find((e) => e.querySelector('.linklike')?.textContent === 'Стоимость ' + ${i})?.querySelector('.cost') || {textContent: null}).textContent`);
      const ok = c.shown == null ? p.cost === c.stored && shown == null : p.cost === c.stored && shown && shown.replace(/\u00a0|\u202f/g, ' ').includes(c.shown);
      check('PL-COST-' + i, `стоимость ${c.v}: ${c.expect}`, r.submitted && ok, `сохранено ${c.stored}, показано «${c.shown == null ? '—' : c.shown}»`, `stored=${p && p.cost} shown="${shown}"`);
    }
  }

  // Время, категория, ссылка
  r = await addPlace('0', { name: 'Со временем', time: '09:30', category: 'food', url: 'https://example.com/tickets', lat: '35.70', lng: '139.70' });
  p = await byName('Со временем');
  const timeShown = await page.evaluate(`Array.from(document.querySelectorAll('.item')).find((e) => e.querySelector('.linklike')?.textContent === 'Со временем')?.querySelector('.time').textContent`);
  const urlLinks = await page.evaluate(`Array.from(document.querySelectorAll('a[href*="example.com/tickets"]')).length`);
  check('PL-TIME-1', 'время и категория места сохраняются и показываются', r.submitted && p.time === '09:30' && p.category === 'food' && timeShown === '09:30', 'время 09:30 в карточке', `stored=${p.time}/${p.category} shown="${timeShown}"`);
  check('PL-URL-1', 'ссылка места (сайт, билеты) открывается из приложения', r.submitted && p.url === 'https://example.com/tickets' && urlLinks > 0, 'в карточке или окне места есть ссылка на сайт', `stored url="${p.url}" ссылок в интерфейсе: ${urlLinks}`);
  r = await addPlace('0', { name: 'Плохая ссылка', url: 'not a url', lat: '35.70', lng: '139.70' });
  check('PL-URL-2', 'неверный формат ссылки блокируется', !r.submitted && r.invalid.some((x) => /url/.test(x)), 'сообщение о формате URL', JSON.stringify(r));
  await closeModalIfAny();
  await addPlace('0', { name: 'Недопустимый протокол', url: 'ftp://example.com/tickets' });
  check('PL-URL-3', 'ссылки места ограничены HTTP и HTTPS', await exists('form[data-form="place"]') && !(await dayNames(0)).includes('Недопустимый протокол'), 'форма открыта, место не сохранено', (await texts('.toast')).join(' | '));
  await closeModalIfAny();

  // Редактирование и удаление
  r = await editPlace(editBtn(item(0, 0)), { notes: 'изменено', time: '11:11' });
  p = await byName('A');
  check('PL-EDIT-1', 'редактирование сохраняет поля места', r.submitted && p.notes === 'изменено' && p.time === '11:11' && (await dayNames(0))[0] === 'A', 'заметка и время обновились, место осталось первым', JSON.stringify(p));
  const nBefore = (await places()).length;
  await click(`${item(1, 0)} [data-action="delete-place"]`);
  await sleep(250);
  await click('[data-action="close-modal"]');
  await sleep(1000);
  check('PL-DEL-1', 'удаление места → «Отмена»: место остаётся', (await places()).length === nBefore, `${nBefore} мест`, `${(await places()).length} мест`);
  await click(`${item(1, 0)} [data-action="delete-place"]`);
  await sleep(250);
  await click('[data-action="confirm-yes"]');
  await sleep(1000);
  check('PL-DEL-2', 'удаление места → «Удалить»: место удалено', (await places()).length === nBefore - 1 && !(await byName('D')), `${nBefore - 1} мест`, `${(await places()).length} мест`);

  // Геокодер всегда «находит» объект. Первый ответ намеренно приходит после второго.
  await page.evaluate(`(() => {
    window.qaGeoCalls = [];
    window.qaFetch = window.fetch;
    window.fetch = async (url, opts) => {
      const u = new URL(url);
      if (!['nominatim.openstreetmap.org', 'photon.komoot.io'].includes(u.hostname)) return window.qaFetch(url, opts);
      const name = u.searchParams.get('q').split(',')[0];
      qaGeoCalls.push({ name, time: Date.now(), host: u.hostname });
      if (name === 'Старый запрос') await new Promise(resolve => { window.qaRelease = resolve; });
      // Photon по русскому названию зарубежного места отвечает случайным объектом (так делает настоящий сервис).
      const junk = name === 'Сибуя';
      const data = u.hostname === 'photon.komoot.io'
        ? { features: [{ properties: { name: junk ? 'Япона мама' : name, city: junk ? 'Бишкек' : 'Токио' }, geometry: { coordinates: [139, 35] } }] }
        : [{ display_name: name + ', Токио', lat: '35', lon: '139' }];
      return { ok: true, json: async () => data };
    };
  })()`);
  const manual = ['Сибуя', 'Завтрак в кафе у отеля', 'Обед', 'Парк', 'Прогулка по набережной'];
  for (const name of manual) await addPlace('2', { name });
  const stored = await places();
  const autoCalls = await page.evaluate('qaGeoCalls.length');
  for (const [i, name] of manual.entries()) {
    const g = stored.find((x) => x.name === name);
    check('PL-GEO-' + (i < 2 ? i + 1 : 3), `без выбора в поиске «${name}» сохраняется без метки`, autoCalls === 0 && g && g.lat == null && g.lng == null && !g.address, 'нет запросов, координат и адреса', `запросов=${autoCalls}, место=${JSON.stringify(g)}`);
  }
  await shot('02-autogeocode');

  await click('[data-action="add-place"][data-day="2"]');
  const search = async (q) => {
    await page.fill('#place-search', q);
    await page.evaluate(`document.querySelector('#place-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))`);
  };
  await search('Старый запрос');
  await sleep(550);
  await search('Музей');
  await sleep(1200);
  await page.evaluate('window.qaRelease?.()');
  await sleep(150);
  const calls = await page.evaluate('qaGeoCalls');
  const found = await texts('#place-search-results .r-name');
  check('PL-SEARCH-1', 'Enter отменяет отложенный поиск, старый ответ не заменяет новый', calls.length === 2 && found.join() === 'Музей', 'два запроса, один результат «Музей»', JSON.stringify({ calls, found }));
  check('PL-SEARCH-2', 'запросы к Nominatim разделены паузой', calls.length === 2 && calls.every(c => c.host === 'nominatim.openstreetmap.org') && calls[1].time - calls[0].time >= 990, 'пауза не меньше секунды с учётом точности таймера', JSON.stringify(calls));
  await click('#place-search-results button');
  await fill('form[data-form="place"]', { cost: '25', currency: 'EUR' });
  await submit('form[data-form="place"]');
  p = await byName('Музей');
  check('PL-GEO-4', 'выбор в поиске сохраняет координаты', p && p.lat === 35 && p.lng === 139 && p.address.includes('Токио'), '35, 139, адрес в Токио', JSON.stringify(p));
  check('PL-CUR-1', 'для места можно выбрать отдельную валюту', p && p.currency === 'EUR' && (await texts('.item .cost')).some(v => /25\s*€/.test(v)), '25 €', JSON.stringify(p));
  if (p) {
    await click(`.item[data-id="${p.id}"] [data-action="edit-place"]`);
    await click('[data-action="clear-place-coordinates"]');
    await submit('form[data-form="place"]');
    p = await byName('Музей');
    check('PL-GEO-5', 'сброс координат сохраняет адрес и стоимость', p && p.lat == null && p.lng == null && p.address.includes('Токио') && p.cost === 25 && p.currency === 'EUR', 'без координат, с адресом и суммой 25 €', JSON.stringify(p));
  }

  // Подсказки при вводе идут только в Photon; Enter и кнопка «Найти» — точный поиск в Nominatim один раз,
  // повторный запрос того же текста берётся из кэша (политика Nominatim: кэшировать и не чаще запроса в секунду).
  await page.evaluate('qaGeoCalls.length = 0');
  await closeModalIfAny();
  await click('[data-action="add-place"][data-day="2"]');
  await page.fill('#place-search', 'Сибуя');
  await sleep(900);
  const typed = { calls: await page.evaluate('qaGeoCalls.map((c) => c.host.split(".")[0])'), names: await texts('#place-search-results .r-name'), hint: await text('#place-search-results .empty') };
  check('PL-SEARCH-3', 'при вводе ищет только Photon; на случайный результат подсказывает точный поиск', typed.calls.join() === 'photon' && typed.names.join() === 'Япона мама' && /«Найти»/.test(typed.hint || ''), 'один запрос в Photon, над результатом подсказка «Нажмите «Найти» или Enter»', JSON.stringify(typed));
  await page.evaluate(`document.querySelector('#place-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))`);
  await sleep(700);
  const exact = { names: await texts('#place-search-results .r-name'), hint: await exists('#place-search-results .empty') };
  await page.evaluate(`document.querySelector('#place-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))`);
  await click('.search-go[data-src="place-search"]');
  await sleep(600);
  const searchCalls = await page.evaluate('qaGeoCalls.map((c) => c.host.split(".")[0])');
  check('PL-SEARCH-4', 'Enter и кнопка «Найти» обращаются к Nominatim один раз — повторный запрос берётся из кэша', exact.names.join() === 'Сибуя' && !exact.hint && searchCalls.join() === 'photon,nominatim', '«Сибуя» без подсказки; всего два запроса: Photon, затем Nominatim', JSON.stringify({ exact, calls: searchCalls }));
  await closeModalIfAny();
  await page.evaluate('window.fetch = window.qaFetch; delete window.qaFetch; delete window.qaRelease; delete window.qaGeoCalls');

  // ===== Порядок мест: переходы состояний ===============================
  await boot({ version: 1, trips: [baseTrip()] });
  await go(IT);
  // Контроль: последнее место после редактирования остаётся последним
  r = await editPlace(editBtn(item(0, 2)), { notes: 'x' });
  check('OR-CTL-1', 'редактирование последнего места не меняет порядок', (await dayNames(0)).join() === 'A,B,C', 'A, B, C', (await dayNames(0)).join());
  // Переставили: C, A, B (у C order = 0)
  await drag(item(0, 2), item(0, 0), 'top');
  await sleep(500);
  check('OR-DND-0', 'расстановка перед проверкой: C, A, B', (await dayNames(0)).join() === 'C,A,B', 'C, A, B', (await dayNames(0)).join());
  r = await editPlace(editBtn(item(0, 0)), { time: '09:05' });
  const afterEditFirst = await dayNames(0);
  p = await byName('C');
  check('OR-EDIT-FIRST', 'редактирование ПЕРВОГО места дня (после перестановки) не меняет его позицию', r.submitted && afterEditFirst.join() === 'C,A,B' && p.time === '09:05', 'C остаётся первым', `порядок=${afterEditFirst.join()} order=${p.order}`);
  await shot('02-edit-first-place');

  // Смена дня через форму редактирования
  await boot({ version: 1, trips: [baseTrip()] });
  await go(IT);
  r = await editPlace(editBtn(item(0, 0)), { day: '1' });
  const d1 = await dayNames(1);
  check('OR-EDIT-DAY', 'смена дня в форме места добавляет его в конец нового дня (как «Перенести»)', r.submitted && d1[d1.length - 1] === 'A', 'день 2: D, E, A', `день 2: ${d1.join()}`);

  // Новое место — в конец дня
  r = await addPlace('0', { name: 'Хвост', lat: '35.70', lng: '139.70' });
  check('OR-NEW-LAST', 'новое место встаёт в конец дня', (await dayNames(0)).slice(-1)[0] === 'Хвост', 'последнее — «Хвост»', (await dayNames(0)).join());

  // ===== Drag-and-drop: границы «верх/низ карточки» =====================
  await boot({ version: 1, trips: [baseTrip()] });
  await go(IT);
  await drag(item(0, 0), item(0, 2), 'top');
  await sleep(400);
  check('DD-01', 'перетаскивание на верх половины карточки: перед целью', (await dayNames(0)).join() === 'B,A,C', 'B, A, C', (await dayNames(0)).join());
  await drag(item(0, 0), item(0, 2), 'bottom');
  await sleep(400);
  check('DD-02', 'перетаскивание на нижнюю половину карточки: после цели', (await dayNames(0)).join() === 'A,C,B', 'A, C, B', (await dayNames(0)).join());
  await drag(item(0, 0), item(0, 0), 'bottom');
  await sleep(400);
  check('DD-03', 'перетаскивание на самого себя ничего не меняет', (await dayNames(0)).join() === 'A,C,B', 'A, C, B', (await dayNames(0)).join());
  await drag(item(0, 0), zone(1), 'bottom');
  await sleep(400);
  check('DD-04', 'перетаскивание в другой день: в конец дня', (await dayNames(0)).join() === 'C,B' && (await dayNames(1)).join() === 'D,E,A', 'день 1: C, B; день 2: D, E, A', `${(await dayNames(0)).join()} | ${(await dayNames(1)).join()}`);
  await drag(item(1, 0), zone(''), 'bottom');
  await sleep(400);
  check('DD-05', 'перетаскивание в «Идеи»', (await dayNames(1)).join() === 'E,A' && (await dayNames('ideas')).join() === 'F,D', 'Идеи: F, D', `${(await dayNames(1)).join()} | ${(await dayNames('ideas')).join()}`);
  const d6 = await drag(item('ideas', 0), item(0, 1), 'bottom');
  await sleep(400);
  const st = await state();
  const fPl = st.trips[0].places.find((x) => x.name === 'F');
  check('DD-06', 'перетаскивание из «Идеи» в день', d6 === 'ok' && (await dayNames(0)).join() === 'C,B,F' && fPl.day === 0, 'день 1: C, B, F', `drag=${d6} ${(await dayNames(0)).join()} F.day=${fPl.day}`);
  const orders = st.trips[0].places.filter((x) => x.day === 0).map((x) => x.order).sort((a, b) => a - b);
  check('DD-07', 'после перетаскивания порядок сохраняется (0, 10, 20)', orders.join() === '0,10,20', '0,10,20', orders.join());

  // ===== Перенос через окно «Перенести в день» ==========================
  await boot({ version: 1, trips: [baseTrip()] });
  await go(IT);
  await click(`${item(0, 1)} [data-action="move-day"]`);
  await sleep(250);
  const moveOptions = await texts('[data-action="move-to-day"] .name');
  check('MV-01', 'окно переноса предлагает «Идеи» и все дни поездки', moveOptions.join() === 'Идеи (без дня),День 1,День 2,День 3', 'Идеи, День 1, День 2, День 3', moveOptions.join());
  await click('[data-action="move-to-day"][data-day="2"]');
  await sleep(1000);
  check('MV-02', 'перенос в день 3: место в конце дня 3', (await dayNames(0)).join() === 'A,C' && (await dayNames(2)).join() === 'B', 'день 1: A, C; день 3: B', `${(await dayNames(0)).join()} | ${(await dayNames(2)).join()}`);
  await click(`${item(2, 0)} [data-action="move-day"]`);
  await sleep(250);
  await click('[data-action="move-to-day"][data-day=""]');
  await sleep(1000);
  check('MV-03', 'перенос в «Идеи»', (await dayNames('ideas')).join() === 'F,B', 'Идеи: F, B', (await dayNames('ideas')).join());

  // ===== Оптимизация дня ================================================
  // Геометрия «плохого» порядка: точки лежат на прямой в порядке 0, 5, 1, 4 км.
  const line = (i, km, o = {}) => mkPlace(i, Object.assign({ name: 'P' + i, day: 0, lat: 35.70 + km * 0.009, lng: 139.70, order: i * 10, time: '' }, o));
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', places: [line(1, 0), line(2, 5), line(3, 1), line(4, 4)] })] });
  await go(IT);
  const kmBefore = await text(daySub(0));
  await click('[data-action="optimize-day"][data-day="0"]');
  await sleep(900);
  const kmAfter = await text(daySub(0));
  const optToast = (await texts('.toast')).join(' | ');
  check('OP-01', 'оптимизация сокращает путь дня', (await dayNames(0)).join() === 'P1,P3,P4,P2' && kmOf(kmAfter) < kmOf(kmBefore), 'порядок P1, P3, P4, P2; путь короче', `${kmBefore.trim()} → ${kmAfter.trim()} | ${optToast}`);
  check('OP-01a', 'сообщение показывает путь до и после', /оптимизирован: [\d.,]+ км → [\d.,]+ км/.test(optToast), '«Маршрут дня 1 оптимизирован: X км → Y км»', optToast);
  await click('[data-action="optimize-day"][data-day="0"]');
  await sleep(400);
  check('OP-02', 'повторная оптимизация: «уже оптимальный»', (await texts('.toast')).some((x) => /уже оптимальный/.test(x)), 'тост «Маршрут этого дня уже оптимальный»', (await texts('.toast')).join(' | '));

  await boot({ version: 1, trips: [mkTrip({ id: 't_it', places: [line(1, 0), line(2, 5, { lat: null }), line(3, 1)] })] });
  await go(IT);
  await click('[data-action="optimize-day"][data-day="0"]');
  await sleep(400);
  check('OP-03', 'меньше 3 мест с координатами: внятное сообщение', (await texts('.toast')).some((x) => /хотя бы 3 места с координатами/.test(x)), 'тост «Нужно хотя бы 3 места с координатами»', (await texts('.toast')).join(' | '));

  // Место без координат в начале дня
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', places: [mkPlace(1, { name: 'Без коорд', day: 0, lat: null, lng: null, order: 0, time: '09:00' }), line(2, 0, { order: 10 }), line(3, 5, { order: 20 }), line(4, 1, { order: 30 })] })] });
  await go(IT);
  const beforeNoCoord = (await dayNames(0)).join();
  await click('[data-action="optimize-day"][data-day="0"]');
  await sleep(900);
  const afterNoCoord = (await dayNames(0)).join();
  check('OP-04', 'оптимизация не двигает места без координат (они не участвуют в маршруте)', afterNoCoord === 'Без коорд,P2,P4,P3', '«Без коорд» остаётся первым: Без коорд, P2, P4, P3', `${beforeNoCoord} → ${afterNoCoord}`);
  await shot('02-optimize-nocoord');

  // Оптимизация и время
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', places: [line(1, 0, { time: '09:00' }), line(2, 5, { time: '10:00' }), line(3, 1, { time: '11:00' }), line(4, 4, { time: '12:00' })] })] });
  await go(IT);
  await click('[data-action="optimize-day"][data-day="0"]');
  await sleep(900);
  const timesAfter = await dayTimes(0);
  check('OP-05', 'после оптимизации время мест идёт по порядку', timesAfter.join() === timesAfter.slice().sort().join(), 'время по возрастанию', `порядок: ${(await dayNames(0)).join()} время: ${timesAfter.join()}`);
  await shot('02-optimize-time');

  // Кнопка скрыта при ≤ 2 местах
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', places: [line(1, 0), line(2, 5)] })] });
  await go(IT);
  check('OP-06', 'при двух местах в дне кнопки «Оптимизировать» нет', !(await exists('[data-action="optimize-day"]')), 'кнопки нет', `кнопок: ${await count('[data-action="optimize-day"]')}`);

  // ===== Расстояние между точками =======================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', places: [mkPlace(1, { name: 'Рядом 1', day: 0, lat: 35.7000, lng: 139.7000 }), mkPlace(2, { name: 'Рядом 2', day: 0, lat: 35.7001, lng: 139.7000 }), mkPlace(3, { name: 'Далеко', day: 0, lat: 35.7101, lng: 139.7000 })] })] });
  await go(IT);
  const legs = await texts('.item .leg');
  const legTexts = [legs.join(' | '), await text(daySub(0))];
  check('LG-01', 'расстояние между соседними точками показывается осмысленно (не «0,0 км»)', !/0[.,]0 км/.test(legTexts[0]) && !/^0[.,]0 км/.test(legTexts[1].trim()), '«20 м» или «0,02 км»', `отрезки: ${legTexts[0]} | за день: ${legTexts[1].trim()}`);

  // ===== Сокращение поездки: «осиротевшие» места =======================
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', start: '2027-03-20', end: '2027-03-24', places: [mkPlace(1, { name: 'X', day: 4, lat: 35.70, lng: 139.70 }), mkPlace(2, { name: 'Y', day: null, lat: 35.71, lng: 139.71 }), mkPlace(3, { name: 'Z', day: 0, lat: 35.72, lng: 139.72 })] })] });
  await go(IT);
  await click('[data-action="edit-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { end: '2027-03-20' });
  await submit('form[data-form="trip"]');
  await sleep(700);
  const ideasNow = await dayNames('ideas');
  info('ST-00', 'после сокращения до 1 дня в «Идеях» лежат', ideasNow.join());
  // Y (без дня) перетаскиваем НА X (устаревший день 5): Y должен остаться без дня.
  const dragSt = await drag(item('ideas', 1), item('ideas', 0), 'top');
  await sleep(900);
  const st2 = await state();
  const y = st2.trips[0].places.find((x) => x.name === 'Y');
  check('ST-01', 'перестановка внутри «Идеи» не назначает место в несуществующий день', dragSt === 'ok' && y.day == null, 'Y остаётся без дня (null)', `drag=${dragSt} Y.day=${y.day}`);
  // Редактирование «осиротевшего» места
  r = await editPlace(editBtn(item('ideas', 1)), { notes: 'edit orphan' });
  const x = (await state()).trips[0].places.find((p) => p.name === 'X');
  info('ST-02', 'редактирование места с устаревшим номером дня: выбранный в форме день сохраняется?', `X.day=${x.day} notes="${x.notes}"`);

  // ===== Поездка без дат ===============================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_it', start: '', end: '' })] });
  await go(IT);
  const noDateNote = await text('.day .card.empty, main .card.empty');
  r = await addPlace('0', { name: 'Куда-нибудь', lat: '35.70', lng: '139.70' });
  const noDatePlaces = await dayNames('ideas');
  check('ND-01', 'в поездке без дат место добавляется в «Идеи»', r.submitted && noDatePlaces.includes('Куда-нибудь'), 'место в «Идеи»', `ideas=${JSON.stringify(noDatePlaces)}`);
  const nd = (await places()).find((p) => p.name === 'Куда-нибудь');
  check('ND-02', 'у места из поездки без дат день сохранён как «без дня»', nd && nd.day == null, 'day = null', `day=${nd && nd.day}`);
  info('ND-03', 'подсказка для поездки без дат', noDateNote.trim());
} catch (e) { crash('IT-99', 'itinerary suite', e); }

await finish('02-itinerary');
