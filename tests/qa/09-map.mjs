// Карта: фильтр по дням (каждый выбор), устаревший фильтр после сокращения поездки,
// показ места из списка и маршрута, режим добавления по клику (переходы состояний), поиск.
// Usage: node tests/qa/09-map.mjs
import { open, boot, finish, check, info, crash, click, realClick, fill, submit, go, sleep, shot, text, texts, count, exists, saved, page, mkTrip, mkPlace } from './lib.mjs';

const pins = () => page.evaluate(`document.querySelectorAll('#map .pin').length`);
const M = '#/trip/t_m/map';
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
const setFilter = async (v) => { await page.evaluate(`(() => { const s = document.querySelector('#map-day-filter'); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await sleep(400); };
async function openMap(wait = 2500) { await go(M); await sleep(wait); }
async function clickMapCenter() {
  const p = await page.evaluate(`(() => { const r = document.querySelector('#map').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.mouse.click(p.x, p.y);
}
const trip = () => mkTrip({ id: 't_m', start: '2027-03-20', end: '2027-03-22', center: { lat: 35.68, lng: 139.76 }, places: [
  ...[0, 1, 2].flatMap((d) => [1, 2, 3].map((i) => mkPlace(d * 3 + i, { name: `День${d + 1}-место${i}`, day: d, lat: 35.65 + d * 0.02 + i * 0.004, lng: 139.70 + d * 0.01 }))),
  mkPlace(10, { name: 'Идея с координатами', day: null, lat: 35.71, lng: 139.75 }),
  mkPlace(11, { name: 'Идея без координат', day: null, lat: null, lng: null })
], bookings: [
  { id: 'bk1', type: 'hotel', title: 'Отель', start: '2027-03-20T15:00', end: '2027-03-22T11:00', address: 'Сибуя', lat: 35.6585, lng: 139.7005, confirmation: '', url: '', cost: null, currency: 'RUB', notes: '' },
  { id: 'bk2', type: 'flight', title: 'Рейс', start: '2027-03-20T09:30', end: '', address: 'Шереметьево', lat: null, lng: null, confirmation: '', url: '', cost: null, currency: 'RUB', notes: '' }
] });

try {
  await open();
  await boot({ version: 1, trips: [trip()] });
  await openMap(4000);
  check('MAP-1', 'карта показывает метки всех мест с координатами и броней', (await pins()) === 10 + 1, '10 мест + 1 бронь = 11 меток', await pins());
  info('MAP-1a', 'группы в списке «Места»', (await texts('.pl-title')).join(' | '));
  await shot('09-map-all');

  // Каждый выбор фильтра
  for (const [v, expect] of [['0', 3], ['1', 3], ['2', 3], ['all', 10]]) {
    await setFilter(v);
    const n = await pins();
    const groups = await texts('.pl-title');
    check('MAP-FILTER-' + v, `фильтр «${v === 'all' ? 'Все дни' : 'День ' + (Number(v) + 1)}»: метки и список соответствуют`, n === expect + 1 && (v === 'all' ? groups.length === 4 : groups.length === 1 && groups[0].startsWith('День ' + (Number(v) + 1))), `${expect} меток мест (+1 бронь), ${v === 'all' ? 4 : 1} групп(а)`, `меток=${n} группы=${JSON.stringify(groups)}`);
  }
  await setFilter('all');

  // Список: место без координат выключено, по клику на место открывается попап
  const disabledCount = await count('.pl-item[disabled]');
  check('MAP-2', 'место без координат в списке помечено и выключено', disabledCount === 1, '1 выключенный пункт', disabledCount);
  await click('.pl-item[data-id="p1"]');
  await sleep(1300);
  check('MAP-3', 'клик по месту в списке открывает его попап на карте', (await count('#map .leaflet-popup')) === 1 && /День1-место1/.test(await text('#map .leaflet-popup')), 'попап «День1-место1»', `попапов=${await count('#map .leaflet-popup')}`);

  // Из маршрута: «Показать на карте»
  await go('#/trip/t_m/itinerary');
  await sleep(400);
  await click('.item[data-id="p5"] [data-action="show-on-map"]');
  await sleep(3000);
  check('MAP-4', 'кнопка «Показать на карте» в маршруте открывает карту с попапом места', /\/map$/.test(await page.evaluate('location.hash')) && (await count('#map .leaflet-popup')) === 1 && /День2-место2/.test(await text('#map .leaflet-popup')), 'карта, попап «День2-место2»', `hash=${await page.evaluate('location.hash')} попап="${(await text('#map .leaflet-popup')).trim()}"`);

  // Устаревший фильтр: выбран день 3 → поездку сократили до 1 дня
  await setFilter('2');
  await go('#/trip/t_m/itinerary');
  await click('[data-action="edit-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { end: '2027-03-20' });
  await submit('form[data-form="trip"]');
  await sleep(500);
  await openMap(3000);
  const stale = await page.evaluate(`({ shown: document.querySelector('#map-day-filter').selectedOptions[0].textContent, options: Array.from(document.querySelector('#map-day-filter').options).map((o) => o.textContent), pins: document.querySelectorAll('#map .pin').length, list: document.querySelector('#map-list').textContent.trim() })`);
  check('MAP-5', 'после сокращения поездки фильтр дней сбрасывается на существующий день', stale.pins >= 3 + 1 && !(stale.list || '').startsWith('Нет мест'), 'показаны места (фильтр «Все дни» или «День 1»)', `выпадающий список показывает «${stale.shown}» (${stale.options.join(' / ')}), меток=${stale.pins}, список="${stale.list}"`);
  await shot('09-map-stale-filter');
  await setFilter('all');

  // Режим добавления по клику: переходы состояний выкл → вкл → клик → окно → выкл
  const label = () => text('[data-action="toggle-add-mode"]');
  const l0 = (await label()).trim();
  await click('[data-action="toggle-add-mode"]');
  await sleep(300);
  const l1 = (await label()).trim();
  const addModeClass = await page.evaluate(`document.querySelector('#map-wrap').classList.contains('add-mode')`);
  check('MAP-6', 'режим добавления включается (кнопка и курсор меняются, есть подсказка)', /вкл/.test(l0) === false && /вкл/.test(l1) && addModeClass && (await texts('.toast')).some((x) => /кликните по карте/i.test(x)), 'кнопка «Режим добавления: вкл», тост-подсказка', `${l0} → ${l1}`);
  await clickMapCenter();
  await sleep(4000);
  const modal = await page.evaluate(`(() => { const f = document.querySelector('form[data-form="place"]'); return f ? { name: f.elements.name.value, address: f.elements.address.value, lat: f.elements.lat.value, lng: f.elements.lng.value, day: f.elements.day.value } : null; })()`);
  check('MAP-7', 'клик по карте в режиме добавления открывает окно места с координатами и адресом', !!modal && modal.lat !== '' && modal.lng !== '' && (modal.name !== '' || modal.address !== ''), 'окно «Добавить место» с заполненными координатами, названием/адресом', JSON.stringify(modal));
  await shot('09-map-click-add');
  await closeModalIfAny();
  await sleep(300);
  await click('[data-action="toggle-add-mode"]');
  await sleep(300);
  const l2 = (await label()).trim();
  await clickMapCenter();
  await sleep(2500);
  check('MAP-8', 'после выключения режима клик по карте ничего не добавляет', !/вкл/.test(l2) && !(await exists('form[data-form="place"]')), 'режим выключен, окно не открывается', `${l2} modal=${await exists('form[data-form="place"]')}`);

  // Фильтр + добавление: новый день подставляется из фильтра
  await setFilter('0');
  await page.evaluate(`(() => { const i = document.querySelector('#map-search'); i.value = 'Сибуя'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(2500);
  const typedNames = await texts('#map-search-results .r-name');
  const typedHint = await text('#map-search-results .empty');
  // Русское название зарубежного места Photon обычно не находит: тогда подсказка предлагает точный поиск,
  // а Enter (настоящий Nominatim) находит нужное место.
  await page.evaluate(`document.querySelector('#map-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))`);
  await sleep(4500);
  const exact = { names: await texts('#map-search-results .r-name'), addrs: await texts('#map-search-results .r-addr'), hint: await exists('#map-search-results .empty') };
  await click('.search-go[data-src="map-search"]');
  await sleep(400);
  const found = await count('#map-search-results button');
  check('MAP-9b', 'подсказки при вводе не находят точного совпадения — предлагается «Найти» или Enter; точный поиск находит Сибую в Токио', (typedNames.some((n) => /Сибуя/i.test(n)) || /Найти/.test(typedHint || '')) && exact.names.length > 0 && !exact.hint && exact.names.some((n, i) => /Сибуя|Shibuya|渋谷/i.test(n + exact.addrs[i]) && /Токио|Tokyo|東京/i.test(exact.addrs[i] || '')) && found === exact.names.length, 'подсказка при вводе; после Enter — «Сибуя, Токио»; кнопка «Найти» повторяет результат', JSON.stringify({ typedNames, typedHint, exact: exact.names.slice(0, 3).concat(exact.addrs.slice(0, 3)), afterButton: found }));
  info('MAP-9a', 'результатов точного поиска на карте для «Сибуя»', found);
  if (found) {
    await click('#map-search-results button');
    await sleep(400);
    const dayVal = await page.evaluate(`document.querySelector('form[data-form="place"]')?.elements.day.value`);
    check('MAP-9', 'при выбранном дне новое место добавляется в этот день', dayVal === '0', 'в форме выбран «День 1»', `day="${dayVal}"`);
    await closeModalIfAny();
  }

  // «Показать все места»
  await click('[data-action="fit-map"]');
  await sleep(800);
  check('MAP-10', 'кнопка «Показать все места» отрабатывает без ошибок', (await pins()) >= 4, 'карта на месте', `меток=${await pins()}`);

  // Поездка без мест с координатами: карта открывается, меток нет, место в списке помечено как «без координат»
  await boot({ version: 1, trips: [mkTrip({ id: 't_e', places: [mkPlace(1, { lat: null, lng: null })] })] });
  await go('#/trip/t_e/map');
  await sleep(3500);
  const noCoord = await page.evaluate(`({ list: document.querySelector('#map-list')?.textContent || '', disabled: document.querySelectorAll('#map-list .pl-item[disabled]').length, items: document.querySelectorAll('#map-list .pl-item').length })`);
  check('MAP-11', 'карта открывается и без мест с координатами; такое место помечено в списке', (await exists('#map .leaflet-tile-pane')) && (await pins()) === 0 && noCoord.items === 1 && noCoord.disabled === 1, 'карта без меток, «Место 1» в списке выключено', `меток=${await pins()} список="${noCoord.list.trim()}" выключено=${noCoord.disabled}`);
} catch (e) { crash('MAP-99', 'map suite', e); }

await finish('09-map');
