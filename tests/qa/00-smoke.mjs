// Smoke: the stand works end to end (app, CDN assets, tiles, geocoder) before the designed tests run.
// Usage: node tests/qa/00-smoke.mjs
import { open, boot, finish, check, info, crash, click, go, sleep, shot, text, count, exists, page } from './lib.mjs';

try {
  await open();
  await boot(null);
  check('SMOKE-01', 'первый запуск создаёт пример и показывает главную', (await count('.trip-card')) === 1, '1 карточка поездки', await count('.trip-card'));
  info('SMOKE-02', 'заголовок главной', await text('.hero p'));
  check('SMOKE-03', 'Leaflet загружается только при открытии карты', await page.evaluate(`typeof L === 'undefined'`), 'нет Leaflet на главной', await page.evaluate(`typeof L`));
  info('SMOKE-04', 'шрифт подключён', await page.evaluate(`document.fonts.check('15px "Source Sans 3"')`));
  await shot('00-home');

  await click('.trip-card');
  await sleep(600);
  info('SMOKE-05', 'карточек мест в маршруте', await count('.day .item'));
  await shot('00-itinerary');
} catch (e) { crash('SMOKE-99', 'smoke', e); }

try {
  const id = await page.evaluate(`location.hash.split('/')[2]`);
  await go(`#/trip/${id}/map`);
  await sleep(6000);
  check('SMOKE-06', 'карта инициализируется', await exists('#map .leaflet-tile-pane'), 'контейнер карты', await exists('#map .leaflet-tile-pane'));
  info('SMOKE-07', 'загружено плиток карты', await page.evaluate(`document.querySelectorAll('#map .leaflet-tile-loaded').length`));
  info('SMOKE-08', 'меток на карте', await page.evaluate(`document.querySelectorAll('#map .pin').length`));
  await shot('00-map');

  // Geocoder from inside the place modal (network; informational).
  await page.evaluate(`document.querySelector('[data-action="toggle-menu"]')?.click()`);
  await go(`#/trip/${id}/itinerary`);
  await click('[data-action="add-place"][data-day="0"]');
  await sleep(300);
  await page.evaluate(`(() => { const i = document.querySelector('#place-search'); i.value = 'Сибуя'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(5000);
  info('SMOKE-09', 'результатов геокодера для «Сибуя»', await count('#place-search-results button'));
  info('SMOKE-10', 'текст результатов', (await text('#place-search-results')).slice(0, 200));
  await shot('00-place-modal');

  // Direct probe of the geocoder endpoints the app uses.
  const probe = await page.evaluate(`(async () => {
    const out = {};
    for (const [k, u] of Object.entries({
      nominatim: 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&accept-language=ru&q=' + encodeURIComponent('Сибуя, Токио, Япония'),
      photon: 'https://photon.komoot.io/api/?q=' + encodeURIComponent('Сибуя, Токио, Япония') + '&limit=3',
      reverse: 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=ru&lat=35.6595&lon=139.7005'
    })) {
      try { const r = await fetch(u); const j = await r.json(); out[k] = r.status + ' ' + (Array.isArray(j) ? j.length + ' results; first: ' + (j[0] && j[0].display_name || '').slice(0, 80) : (j.display_name || JSON.stringify(j).slice(0, 80))); }
      catch (e) { out[k] = 'ERR ' + e.message; }
    }
    return out;
  })()`);
  info('SMOKE-11', 'прямые запросы к геокодерам', JSON.stringify(probe));
} catch (e) { crash('SMOKE-98', 'map/geocode', e); }

await finish('00-smoke');
