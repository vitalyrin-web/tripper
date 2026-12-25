// Exercises the google.script.run code path with a mock of the Apps Script backend.
// Usage: node tests/test-gas.mjs [baseUrl]
import { openPage, sleep } from './qa/browser.mjs';
import { captureScreenshot } from './test-artifacts.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8765/Index.html';
const { page, problems, close } = await openPage();
const log = (...a) => console.log(...a);
const check = (name, ok, extra = '') => { log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!ok) process.exitCode = 1; };

// The mock mirrors the real google.script.run contract: chained runner, async callback,
// server functions receive and return JSON strings.
await page.addInitScript(`
(function () {
  var KEY = 'mock_gas_state';
  window.__gasCalls = []; window.__gasErrors = []; window.__failSave = false;
  var api = {
    apiLoadState: function () {
      var raw = localStorage.getItem(KEY);
      return JSON.stringify({ state: raw ? JSON.parse(raw) : null, meta: { storage: 'google-sheets', sheetUrl: 'https://docs.google.com/mock', serviceUrl: 'https://script.google.com/macros/mock/exec' } });
    },
    apiSaveState: function (json) {
      if (window.__failSave) throw new Error('mock: quota exceeded');
      if (typeof json !== 'string') throw new Error('not a string');
      var parsed = JSON.parse(json);
      if (!parsed || !Array.isArray(parsed.trips)) throw new Error('bad state');
      localStorage.setItem(KEY, json);
      return JSON.stringify({ ok: true });
    }
  };
  window.google = { script: { run: (function () {
    function Runner(ok, err) { this._ok = ok; this._err = err; }
    Runner.prototype.withSuccessHandler = function (fn) { this._ok = fn; return this; };
    Runner.prototype.withFailureHandler = function (fn) { this._err = fn; return this; };
    Object.keys(api).forEach(function (name) {
      Runner.prototype[name] = function (arg) {
        var self = this;
        window.__gasCalls.push({ name: name, type: typeof arg, len: typeof arg === 'string' ? arg.length : 0 });
        setTimeout(function () {
          try { var res = api[name](arg); if (self._ok) self._ok(res); }
          catch (e) { window.__gasErrors.push(String(e)); if (self._err) self._err(e); }
        }, 120);
      };
    });
    return new Runner();
  })() } };
})();
`);

try {
  await page.goto(base);
  await page.evaluate(`localStorage.clear()`);
  await page.goto(base);
  await sleep(3000);
  const calls = await page.evaluate(`window.__gasCalls`);
  check('loads state through google.script.run', calls.some((c) => c.name === 'apiLoadState' && c.type === 'undefined'), JSON.stringify(calls));
  check('seeds sample and saves a JSON string', calls.some((c) => c.name === 'apiSaveState' && c.type === 'string' && c.len > 1000), 'calls=' + calls.length);
  check('no backend errors', (await page.evaluate(`window.__gasErrors.length`)) === 0, JSON.stringify(await page.evaluate(`window.__gasErrors`)));
  check('meta from backend reaches the menu', (await page.evaluate(`document.querySelector('.menu')?.textContent`)).includes('Открыть таблицу данных'));

  await page.click('.trip-card');
  await sleep(600);
  const before = await page.evaluate(`document.querySelectorAll('.day')[0].querySelectorAll('.item').length`);
  await page.evaluate(`document.querySelector('[data-action="add-place"][data-day="0"]').click()`);
  await sleep(300);
  await page.fill('form[data-form="place"] [name=name]', 'Мост Сибуя');
  await page.evaluate(`document.querySelector('form[data-form="place"] [name=lat]').value='35.66'; document.querySelector('form[data-form="place"] [name=lng]').value='139.7'`);
  await page.evaluate(`document.querySelector('form[data-form="place"]').requestSubmit()`);
  await sleep(2500);
  check('save status returns to saved', (await page.evaluate(`document.querySelector('.save-status').className`)).includes('ok'), await page.evaluate(`document.querySelector('.save-status').textContent.trim()`));

  await page.goto(base + '#/');
  await page.reload();
  await sleep(2500);
  check('reload reads edited state from backend', (await page.evaluate(`JSON.parse(localStorage.getItem('mock_gas_state')).trips[0].places.length`)) === 20, 'places=' + await page.evaluate(`JSON.parse(localStorage.getItem('mock_gas_state')).trips[0].places.length`));
  check('sample toast not shown again', (await page.evaluate(`document.querySelectorAll('.trip-card').length`)) === 1);

  // Failure path: backend rejects the save
  await page.evaluate(`window.__failSave = true`);
  await page.evaluate(`document.querySelector('.trip-card').click()`);
  await sleep(500);
  await page.evaluate(`document.querySelector('[data-action="add-place"][data-day=""]').click()`);
  await sleep(300);
  await page.fill('form[data-form="place"] [name=name]', 'Идея без координат');
  await page.evaluate(`document.querySelector('form[data-form="place"]').requestSubmit()`);
  await sleep(4000);
  check('save failure is surfaced', (await page.evaluate(`document.querySelector('.save-status').className`)).includes('error'), await page.evaluate(`document.querySelector('.save-status').textContent.trim()`));
  await page.evaluate(`window.__failSave = false`);
  // Trigger a retry by editing something
  await page.evaluate(`document.querySelector('[data-action="edit-place"]').click()`);
  await sleep(300);
  await page.fill('form[data-form="place"] [name=notes]', 'проверка');
  await page.evaluate(`document.querySelector('form[data-form="place"]').requestSubmit()`);
  await sleep(3000);
  check('recovers after backend is back', (await page.evaluate(`document.querySelector('.save-status').className`)).includes('ok'));
  check('retry persisted latest state', (await page.evaluate(`JSON.parse(localStorage.getItem('mock_gas_state')).trips[0].places.some(p => p.notes === 'проверка')`)) === true);
  await captureScreenshot(page, '12-gas-mode.png');

  log('\nconsole/network problems:', problems.length ? '\n  ' + problems.join('\n  ') : 'none');
  if (problems.length) process.exitCode = 1;
} catch (e) {
  console.error('TEST CRASHED', e);
  process.exitCode = 1;
} finally {
  await close();
}
