// Runs the app inside the simulated Apps Script hosting model (tests/gas-sim-server.mjs):
// cross-origin sandboxed iframe, injected google.script.run, state on the server.
// Usage: node tests/test-iframe.mjs
import { openPage, sleep } from './qa/browser.mjs';
import { captureScreenshot } from './test-artifacts.mjs';

const wrapperUrl = process.argv[2] || 'http://localhost:8766/exec';
const appOrigin = process.env.QA_APP_ORIGIN || 'http://localhost:8767';
const log = (...a) => console.log(...a);
const check = (name, ok, extra = '') => { log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!ok) process.exitCode = 1; };

await fetch(appOrigin + '/_sim?reset=1&fail=0');
const { page, problems, close } = await openPage();
let ev = async () => { throw new Error('frame not ready'); };

try {
  await page.goto(wrapperUrl);
  await sleep(4500);
  const frame = page.frameLocator('iframe');
  const app = page.frame({ url: new RegExp('^' + appOrigin + '/echo') });
  check('app iframe is on a different origin than the wrapper', !!app && new URL(app.url()).origin !== new URL(page.url()).origin);
  ev = expression => app.evaluate(expression);
  const realClick = selector => frame.locator(selector).first().click();
  check('google.script.run is what the app sees', (await ev(`typeof google !== 'undefined' && typeof google.script.run.apiLoadState`)) === 'function');
  check('app renders inside the sandboxed iframe', (await ev(`document.querySelectorAll('.trip-card').length`)) >= 1, await ev(`document.querySelector('.hero p')?.textContent`));
  check('Leaflet is deferred until the map opens', (await ev(`typeof L`)) === 'undefined');
  const sim = await (await fetch(appOrigin + '/_sim')).json();
  check('sample was saved to the simulated backend', sim.trips === 1 && sim.stats.save >= 1, JSON.stringify(sim));
  await captureScreenshot(page, '13-iframe-home.png');

  // Routing via location.hash inside the iframe
  const id = await ev(`document.querySelector('.trip-card').dataset.id`);
  await ev(`location.hash = '#/trip/${id}/map'`);
  await sleep(6000);
  check('Leaflet loads in the iframe on demand', (await ev(`typeof L`)) === 'object');
  check('map tab renders in the iframe', (await ev(`!!document.querySelector('#map .leaflet-tile-pane')`)) === true, 'markers=' + await ev(`document.querySelectorAll('#map .pin').length`));
  const tiles = await ev(`(() => { const t = Array.from(document.querySelectorAll('#map .leaflet-tile')); return { total: t.length, loaded: t.filter(i => i.complete && i.naturalWidth > 0).length }; })()`);
  check('map tiles load from inside the iframe', tiles.loaded > 0, JSON.stringify(tiles));
  await captureScreenshot(page, '14-iframe-map.png');

  // Geocoding with CORS from the iframe origin
  const geo = await ev(`fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent('Сибуя')).then(r => r.json()).then(j => j.length).catch(e => 'ERR ' + e)`);
  check('geocoder reachable from the iframe', geo === 1, String(geo));

  // A change travels to the backend
  await ev(`location.hash = '#/trip/${id}/itinerary'`);
  await sleep(600);
  await realClick('[data-action="add-place"][data-day="0"]');
  await sleep(300);
  await ev(`(() => { const f = document.querySelector('form[data-form="place"]'); f.elements.name.value = 'Мост'; f.elements.lat.value = '35.66'; f.elements.lng.value = '139.7'; f.requestSubmit(); })()`);
  await sleep(3500);
  const sim2 = await (await fetch(appOrigin + '/_sim')).json();
  check('edit is saved through google.script.run', sim2.trips === 1 && sim2.stats.save >= sim.stats.save + 1, `saves ${sim.stats.save} -> ${sim2.stats.save}`);
  check('save indicator settles', (await ev(`document.querySelector('.save-status').className`)).includes('ok'), await ev(`document.querySelector('.save-status').textContent.trim()`));

  // Reload: state must come back from the backend, not from browser storage
  await page.goto(wrapperUrl);
  await sleep(4500);
  const app2 = page.frame({ url: new RegExp('^' + appOrigin + '/echo') });
  ev = expression => app2.evaluate(expression);
  check('reload restores state from the backend', (await ev(`JSON.parse(localStorage.getItem('tripper.v1') || 'null')`)) === null && (await ev(`document.querySelector('.trip-card .trip-meta').textContent`)).includes('20 мест'), await ev(`document.querySelector('.trip-card .trip-meta').textContent`));

  // Backend outage must be surfaced, not silently swallowed
  await fetch(appOrigin + '/_sim?fail=1');
  try {
    await ev(`document.querySelector('.trip-card').click()`);
    await sleep(700);
    await realClick('[data-action="add-place"][data-day="0"]');
    await sleep(300);
    await ev(`(() => { const f = document.querySelector('form[data-form="place"]'); f.elements.name.value = 'Без координат'; f.requestSubmit(); })()`);
    await sleep(9000);
    check('backend failure is shown to the user', (await ev(`document.querySelector('.save-status').className`)).includes('error'), await ev(`document.querySelector('.save-status').textContent.trim()`));
    await captureScreenshot(page, '15-iframe-save-error.png');
  } finally {
    await fetch(appOrigin + '/_sim?fail=0');
  }

  // The failed saves above are expected; what matters is how many retries they caused.
  const outageErrors = problems.filter(p => p.includes('/_api/save') && p.includes('500'));
  for (const error of outageErrors) problems.splice(problems.indexOf(error), 1);
  const failedAttempts = outageErrors.filter(p => p.endsWith(' 500')).length;
  check('save retries back off during an outage instead of hammering the backend', failedAttempts > 0 && failedAttempts <= 4, `retries in 9 s: ${failedAttempts}`);

  // Recovery without any user action: the pending save must go through once the backend is back.
  await sleep(9000);
  const sim3 = await (await fetch(appOrigin + '/_sim')).json();
  check('pending save completes after the backend recovers', sim3.stats.save > sim2.stats.save && sim3.trips === 1, JSON.stringify(sim3.stats));

  log('\nconsole/network problems:', problems.length ? '\n  ' + problems.join('\n  ') : 'none');
  if (problems.length) process.exitCode = 1;
} catch (e) {
  console.error('TEST CRASHED', e);
  process.exitCode = 1;
} finally {
  await close();
}
