// Smoke test: loads the app, walks through every tab, exercises the main flows.
// Usage: node tests/test-ui.mjs [baseUrl]
import { openPage, sleep } from './qa/browser.mjs';
import { captureScreenshot } from './test-artifacts.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8765/Index.html';
const { page, problems, close } = await openPage();
const log = (...a) => console.log(...a);
const check = (name, ok, extra = '') => { log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!ok) process.exitCode = 1; };
// Расстояние до предыдущего места показывается в имени: «1,2 км» или «111 м» (метры — для коротких перегонов).
const names = (day) => page.evaluate(`Array.from(document.querySelectorAll('.day')[${day}].querySelectorAll('.item .name')).map(n => n.textContent.replace(/\\s*\\d+(?:[.,]\\d+)?\\s*(?:км|м)\\s*$/, '').trim())`);
const count = (day) => page.evaluate(`document.querySelectorAll('.day')[${day}].querySelectorAll('.item').length`);

// Drag-and-drop through real DOM events so the actual handlers are exercised.
// src/tgt are JS expressions that resolve to elements.
const dayItem = (day, i) => `document.querySelectorAll('.day')[${day}].querySelectorAll('.item')[${i}]`;
const drag = (srcExpr, tgtExpr, where) => page.evaluate(`(() => {
  const src = ${srcExpr};
  const tgt = ${tgtExpr};
  if (!src || !tgt) return 'MISSING';
  const dt = new DataTransfer();
  src.dispatchEvent(new DragEvent('dragstart', {bubbles:true, cancelable:true, dataTransfer:dt}));
  const r = tgt.getBoundingClientRect();
  const y = ${JSON.stringify(where)} === 'bottom' ? r.bottom - 2 : r.top + 2;
  tgt.dispatchEvent(new DragEvent('dragover', {bubbles:true, cancelable:true, dataTransfer:dt, clientY:y, clientX:r.left + 10}));
  tgt.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:dt, clientY:y, clientX:r.left + 10}));
  src.dispatchEvent(new DragEvent('dragend', {bubbles:true, cancelable:true, dataTransfer:dt}));
  return 'ok';
})()`);

try {
  // Each run starts from a clean profile so the assertions below are deterministic.
  await page.goto(base);
  await page.evaluate(`localStorage.clear()`);
  await page.goto(base);
  await sleep(3500);
  check('home renders trips', (await page.evaluate(`document.querySelectorAll('.trip-card').length`)) >= 1, await page.evaluate(`document.querySelector('.hero p')?.textContent`));
  await captureScreenshot(page, '01-home.png');

  // Trip > itinerary
  await page.click('.trip-card');
  await sleep(600);
  check('itinerary shows days and items', (await page.evaluate(`document.querySelectorAll('.day .item').length`)) >= 15, 'items=' + await page.evaluate(`document.querySelectorAll('.day .item').length`));
  await captureScreenshot(page, '02-itinerary.png');

  const order0 = await names(0);
  check('day 1 initial order', order0[0] === 'Отель в Сибуе' && order0[1] === 'Переход Сибуя', order0.join(' | '));

  // Drag within a day: first item dropped after the third one
  await drag(dayItem(0, 0), dayItem(0, 2), 'bottom');
  await sleep(300);
  const order1 = await names(0);
  check('drag within day reorders', order1[0] === 'Переход Сибуя' && order1[2] === 'Отель в Сибуе', order1.join(' | '));

  // Drag across days: first item of day 1 dropped on day 2's zone
  const c1 = await count(0), c2 = await count(1);
  await drag(dayItem(0, 0), `document.querySelectorAll('.day')[1].querySelector('.items')`, 'bottom');
  await sleep(300);
  check('drag across days moves item', (await count(0)) === c1 - 1 && (await count(1)) === c2 + 1, `${c1}->${await count(0)}, ${c2}->${await count(1)}`);

  // Add place
  const before = await count(0);
  await page.evaluate(`document.querySelector('[data-action="add-place"][data-day="0"]').click()`);
  await sleep(400);
  check('add place modal opens', await page.evaluate(`!!document.querySelector('form[data-form="place"]')`));
  await page.fill('form[data-form="place"] [name=name]', 'Кафе в Сибуе');
  await page.evaluate(`document.querySelector('form[data-form="place"] [name=lat]').value='35.6595'; document.querySelector('form[data-form="place"] [name=lng]').value='139.7012'`);
  await captureScreenshot(page, '03-place-modal.png');
  await page.evaluate(`document.querySelector('form[data-form="place"]').requestSubmit()`);
  await sleep(2500);
  const after = await count(0);
  check('place added to day 1', after === before + 1, `${before} -> ${after}`);

  // Geocoding search inside the modal (network; informational)
  await page.evaluate(`document.querySelector('[data-action="add-place"][data-day="0"]').click()`);
  await sleep(300);
  await page.fill('#place-search', 'Сибуя Токио');
  await sleep(5000);
  const found = await page.evaluate(`document.querySelectorAll('#place-search-results button').length`);
  log(found ? `INFO  geocode returned ${found} results` : 'INFO  geocode returned nothing (network may be unavailable in this environment)');
  if (found) {
    await page.evaluate(`document.querySelector('#place-search-results button').click()`);
    await sleep(200);
    check('search pick fills coordinates', (await page.evaluate(`document.querySelector('form[data-form="place"] [name=lat]').value`)) !== '');
  }
  await page.evaluate(`document.querySelector('[data-action="close-modal"]').click()`);

  // Optimize route on day 1
  const kmBefore = await page.evaluate(`document.querySelectorAll('.day')[0].querySelector('.sub').textContent`);
  await page.evaluate(`document.querySelector('[data-action="optimize-day"][data-day="0"]').click()`);
  await sleep(500);
  const kmAfter = await page.evaluate(`document.querySelectorAll('.day')[0].querySelector('.sub').textContent`);
  log('optimize:', kmBefore.trim(), '=>', kmAfter.trim());
  check('optimize keeps all places', (await count(0)) === after);

  // Move to ideas via the modal
  await page.evaluate(`document.querySelector('.day .item:last-child [data-action="move-day"]').click()`);
  await sleep(300);
  await page.evaluate(`document.querySelector('[data-action="move-to-day"][data-day=""]').click()`);
  await sleep(300);
  check('move to ideas works', (await count(0)) === after - 1);

  // Map
  await page.evaluate(`location.hash = '#/trip/' + location.hash.split('/')[2] + '/map'`);
  await sleep(5000);
  check('map initialized', await page.evaluate(`!!document.querySelector('#map .leaflet-tile-pane')`), 'markers=' + await page.evaluate(`document.querySelectorAll('#map .pin').length`));
  await captureScreenshot(page, '04-map.png');
  await page.evaluate(`document.querySelector('#map-day-filter').value='0'; document.querySelector('#map-day-filter').dispatchEvent(new Event('change',{bubbles:true}))`);
  await sleep(300);
  check('map day filter narrows markers', (await page.evaluate(`document.querySelectorAll('#map .pin').length`)) < 20, 'markers=' + await page.evaluate(`document.querySelectorAll('#map .pin').length`));
  await page.evaluate(`document.querySelector('.pl-item:not([disabled])').click()`);
  await sleep(1200);
  check('popup opens from list', (await page.evaluate(`document.querySelectorAll('#map .leaflet-popup').length`)) === 1);

  // Budget
  await page.evaluate(`location.hash = location.hash.replace('/map', '/budget')`);
  await sleep(500);
  check('budget shows total', (await page.evaluate(`document.querySelector('.big')?.textContent`)) !== '');
  await captureScreenshot(page, '05-budget.png');
  await page.evaluate(`document.querySelector('[data-action="add-expense"]').click()`);
  await sleep(300);
  await page.fill('form[data-form="expense"] [name=name]', 'Сувениры');
  await page.fill('form[data-form="expense"] [name=amount]', '3500');
  await page.evaluate(`document.querySelector('form[data-form="expense"]').requestSubmit()`);
  await sleep(400);
  check('expense added', (await page.evaluate(`document.querySelectorAll('.list .row-item').length`)) === 5);

  // Packing
  await page.evaluate(`location.hash = location.hash.replace('/budget', '/packing')`);
  await sleep(500);
  await page.evaluate(`document.querySelector('[data-change="toggle-item"]:not(:checked)').click()`);
  await sleep(1500); // autosave is debounced by ~700 ms
  check('packing toggle persists', (await page.evaluate(`JSON.parse(localStorage.getItem('tripper.v1')).trips[0].checklists[0].items.filter(i=>i.done).length`)) === 3);
  await page.evaluate(`document.querySelector('.cl-add input').value='Термос'; document.querySelector('.cl-add').requestSubmit()`);
  await sleep(300);
  check('packing item added', (await page.evaluate(`document.querySelector('.checklist .cl-items li:last-child .cl-text').textContent`)) === 'Термос');
  await page.evaluate(`document.querySelector('[data-action="packing-templates"]').click()`);
  await sleep(300);
  await captureScreenshot(page, '06a-templates.png');
  await page.evaluate(`document.querySelector('[data-action="apply-template"][data-key="beach"]').click()`);
  await sleep(300);
  check('template applied', (await page.evaluate(`document.querySelectorAll('.checklist').length`)) === 3);

  // Bookings & notes
  await page.evaluate(`location.hash = location.hash.replace('/packing', '/bookings')`);
  await sleep(500);
  await captureScreenshot(page, '07-bookings.png');
  await page.evaluate(`location.hash = location.hash.replace('/bookings', '/notes')`);
  await sleep(500);
  await captureScreenshot(page, '08-notes.png');

  // Persistence across reload
  await sleep(1500);
  const savedCount = await page.evaluate(`JSON.parse(localStorage.getItem('tripper.v1')).trips[0].expenses.length`);
  check('state persisted to storage', savedCount === 5, 'expenses=' + savedCount);
  await page.goto(base + '#/');
  await page.reload();
  await sleep(2500);
  check('home after reload', (await page.evaluate(`document.querySelectorAll('.trip-card').length`)) === 1);

  // New trip flow
  await page.evaluate(`document.querySelector('[data-action="new-trip"]').click()`);
  await sleep(300);
  await page.fill('form[data-form="trip"] [name=name]', 'Грузия, лето');
  await page.fill('form[data-form="trip"] [name=destination]', 'Тбилиси');
  await page.fill('form[data-form="trip"] [name=start]', '2027-07-01');
  await page.fill('form[data-form="trip"] [name=end]', '2027-07-06');
  await captureScreenshot(page, '09-new-trip.png');
  await page.evaluate(`document.querySelector('form[data-form="trip"]').requestSubmit()`);
  await sleep(800);
  check('new trip created and opened', (await page.evaluate(`document.querySelector('.trip-hero h1')?.textContent`)) === 'Грузия, лето', await page.evaluate(`location.hash`));
  check('new trip has 6 days', (await page.evaluate(`document.querySelectorAll('.day').length`)) === 7, 'days+ideas=' + await page.evaluate(`document.querySelectorAll('.day').length`));

  // Mobile layout
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(600);
  check('mobile bottom nav is short', (await page.evaluate(`document.querySelector('.side').getBoundingClientRect().height`)) < 80, 'height=' + await page.evaluate(`document.querySelector('.side').getBoundingClientRect().height`));
  await captureScreenshot(page, '10-mobile-itinerary.png');
  await page.evaluate(`location.hash = location.hash.replace('/itinerary', '/map')`);
  await sleep(5000);
  await captureScreenshot(page, '11-mobile-map.png');

  log('\nconsole/network problems:', problems.length ? '\n  ' + problems.join('\n  ') : 'none');
  if (problems.length) process.exitCode = 1;
} catch (e) {
  console.error('TEST CRASHED', e);
  process.exitCode = 1;
} finally {
  await close();
}
