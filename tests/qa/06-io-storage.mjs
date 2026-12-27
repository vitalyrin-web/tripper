// Импорт / экспорт JSON, устойчивость хранилища и режим google.script.run.
// Методы: классы эквивалентности (файлы импорта), предугадывание ошибок (повреждённое хранилище,
// отказ записи, повреждённые данные на сервере, несколько вкладок), переходы состояний сохранения.
// Usage: node tests/qa/06-io-storage.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { googleIdentity } from '../gas-identity.mjs';
import { BASE, open, boot, finish, check, info, crash, click, fill, submit, go, sleep, shot, text, texts, exists, saved, reload, loaded, page, mkTrip, mkPlace } from './lib.mjs';

const st = async () => JSON.parse(await saved());
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
const status = () => page.evaluate(`({ cls: document.querySelector('.save-status').className, text: document.querySelector('.save-status').textContent.trim() })`);

// Кормит приложению файл через скрытый input (как это делает выбор файла в диалоге).
async function importJson(content, accept = true) {
  return page.evaluate(`(async () => {
    const input = document.querySelector('#import-file');
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(content)}], 'tripper.json', { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 700));
    const yes = document.querySelector('[data-action="confirm-yes"]');
    const prompt = document.querySelector('.modal p')?.textContent || '';
    if (yes && ${accept}) yes.click();
    return { toasts: Array.from(document.querySelectorAll('.toast')).map((e) => e.textContent), confirm: !!yes, prompt };
  })()`);
}
const menu = async (action) => { await closeModalIfAny(); await click('[data-action="toggle-menu"]'); await sleep(150); await click(`[data-action="${action}"]`); };
// Синтетический beforeunload: слушатель, стоящий после обработчика приложения, видит, переспросило ли оно уход (preventDefault).
const askOnLeave = () => page.evaluate(`(() => {
  let asked = null;
  const probe = (e) => { asked = e.defaultPrevented; };
  window.addEventListener('beforeunload', probe);
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  window.removeEventListener('beforeunload', probe);
  return asked;
})()`);

// Мок google.script.run: цепочка withSuccessHandler/withFailureHandler, асинхронный ответ, JSON-строки.
// Скрипт выполняется в каждом новом документе, включая about:blank, где хранилище недоступно.
const ORIGIN = JSON.stringify(new URL(BASE).origin);
const GAS_MOCK = `(function () {
  var cfg = location.origin === ${ORIGIN} ? JSON.parse(localStorage.getItem('__gas_cfg') || '{}') : {};
  window.__gas = { calls: [], saved: [], errors: [] };
  var KEY = '__gas_store';
  var api = {
    apiLoadState: function () {
      if (cfg.loadFail) throw new Error('mock: backend down');
      if (cfg.loadRaw != null) return cfg.loadRaw;
      var raw = localStorage.getItem(KEY);
      return JSON.stringify({ state: raw ? JSON.parse(raw) : null, meta: { storage: 'google-sheets', sheetUrl: 'https://docs.google.com/mock', serviceUrl: 'https://script.google.com/macros/mock/exec' } });
    },
    apiSaveState: function (json) {
      var c = JSON.parse(localStorage.getItem('__gas_cfg') || '{}');
      if (c.failSave) throw new Error('mock: quota exceeded');
      window.__gas.saved.push(json);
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
        window.__gas.calls.push(name);
        setTimeout(function () {
          try { var res = api[name](arg); if (self._ok) self._ok(res); }
          catch (e) { window.__gas.errors.push(String(e)); if (self._err) self._err(e); }
        }, 150);
      };
    });
    return new Runner();
  })() } };
})();`;
async function bootGas(cfg, store) {
  await page.goto(BASE);
  await loaded();
  // Дожидаемся автосохранения: уход со страницы во время запроса к серверу вызывает подтверждение ухода (GAS-3a).
  for (const t0 = Date.now(); Date.now() - t0 < 8000 && await page.evaluate(`!!document.querySelector('.save-status.saving')`); ) await sleep(200);
  await page.evaluate(`localStorage.clear(); localStorage.setItem('__gas_cfg', ${JSON.stringify(JSON.stringify(cfg))}); ${store ? `localStorage.setItem('__gas_store', ${JSON.stringify(store)});` : ''}`);
  await page.goto('about:blank');
  await page.goto(BASE + '#/');
  // Ждём готовности приложения, а не фиксированной паузы: блокирующий leaflet.js с CDN иногда грузится дольше,
  // и сценарий, начатый по пустой странице, тихо пропускает все шаги.
  await loaded();
  await sleep(2500);
}
// Шаг сценария обязан сработать: click/fill/submit из lib при отсутствии элемента просто возвращают «MISSING».
const must = async (step) => { const r = await step; if (r !== 'ok' && !(r && r.submitted)) throw new Error('шаг сценария не выполнен: ' + JSON.stringify(r)); return r; };

try {
  await open();

  // ===== Экспорт =========================================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_x', name: 'Экспорт', places: [mkPlace(1, { name: 'Место', notes: 'заметка <b>&</b>' })] }), mkTrip({ id: 't_y', name: 'Вторая' })] });
  await page.evaluate(`(() => {
    window.__downloads = [];
    window.__export = null;
    URL.createObjectURL = (blob) => { window.__export = { blob, name: null }; return 'blob:captured'; };
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__export.name = this.download; window.__downloads.push(window.__export); return; } return orig.call(this); };
  })()`);
  await menu('export-json');
  await sleep(400);
  const exp = await page.evaluate(`(async () => window.__export ? { name: window.__export.name, type: window.__export.blob.type, text: await window.__export.blob.text() } : null)()`);
  const parsed = exp ? JSON.parse(exp.text) : null;
  check('IO-EXP-1', 'экспорт скачивает JSON-файл с датой в имени', !!exp && /^tripper-\d{4}-\d{2}-\d{2}\.json$/.test(exp.name) && exp.type === 'application/json', 'tripper-ГГГГ-ММ-ДД.json', exp ? `${exp.name} (${exp.type})` : 'файл не создан');
  check('IO-EXP-2', 'в файле — всё состояние: поездки, места, заметки', !!parsed && parsed.trips.length === 2 && parsed.trips[0].places[0].notes === 'заметка <b>&</b>', '2 поездки, заметка дословно', parsed ? `${parsed.trips.length} поездок` : 'нет данных');

  // ===== Импорт: классы эквивалентности ==================================
  const replacement = JSON.stringify({ version: 1, trips: [mkTrip({ id: 'i1', name: 'Импорт 1' }), mkTrip({ id: 'i2', name: 'Импорт 2' })] });
  let imp = await importJson(replacement, false);
  let s = await st();
  check('IO-IMP-0', 'импорт требует подтверждения до перезаписи', imp.confirm && /замен/i.test(imp.prompt) && imp.prompt.includes('2') && s.trips[0].id === 't_x', 'предупреждение о замене двух поездок', imp.prompt);
  await closeModalIfAny();
  s = await st();
  check('IO-CANCEL', 'отмена импорта сохраняет обе исходные поездки (и ничего не скачивает)', s.trips.map(t => t.id).join() === 't_x,t_y' && (await page.evaluate('window.__downloads.length')) === 1, 't_x,t_y; скачивался только экспорт', `${s.trips.map(t => t.id).join()}; скачиваний: ${await page.evaluate('window.__downloads.length')}`);
  imp = await importJson(replacement);
  s = await st();
  check('IO-IMP-1', 'подтверждённый файл импортируется', s.trips.map(t => t.id).join() === 'i1,i2' && imp.toasts.some((x) => /Импортировано поездок: 2/.test(x)), '«Импортировано поездок: 2»', `${s.trips.length} поездок; ${JSON.stringify(imp.toasts)}`);
  // Отменить импорт иначе нельзя: прежние поездки должны уйти в файл резервной копии.
  const downloads = await page.evaluate(`(async () => Promise.all(window.__downloads.map(async (d) => ({ name: d.name, state: JSON.parse(await d.blob.text()) }))))()`);
  const backup = downloads[downloads.length - 1];
  check('IO-BACKUP-1', 'перед заменой скачивается резервная копия прежних поездок', downloads.length === 2 && /^tripper-backup-\d{4}-\d{2}-\d{2}\.json$/.test(backup.name) && backup.state.trips.map((t) => t.id).join() === 't_x,t_y' && backup.state.trips[0].places[0].notes === 'заметка <b>&</b>' && imp.toasts.some((x) => /резервной копии/.test(x)), 'файл tripper-backup-ГГГГ-ММ-ДД.json с поездками t_x и t_y и сообщение о нём', JSON.stringify({ files: downloads.map((d) => d.name), toasts: imp.toasts }));

  imp = await importJson('{not json');
  s = await st();
  check('IO-IMP-2', 'битый JSON отклоняется, данные не меняются', s.trips.length === 2 && imp.toasts.some((x) => /не похож на экспорт/i.test(x)), 'тост «Файл не похож на экспорт Tripper»', `${s.trips.length} поездок; ${JSON.stringify(imp.toasts)}`);
  imp = await importJson('{"trips": 5}');
  s = await st();
  check('IO-IMP-3', 'JSON без списка поездок отклоняется', s.trips.length === 2 && imp.toasts.some((x) => /не похож/i.test(x)), 'тот же отказ, данные целы', `${s.trips.length} поездок; ${JSON.stringify(imp.toasts)}`);
  imp = await importJson('{"trips": [null]}');
  s = await st();
  check('IO-IMP-4', 'поездка-необъект (null) в списке не роняет приложение', s.trips.length === 2 && imp.toasts.some((x) => /не похож/i.test(x)), 'вежливый отказ, данные целы', `${s.trips.length} поездок; ${JSON.stringify(imp.toasts)}`);
  imp = await importJson('\uFEFF{"trips": [{"id": "bom", "name": "Из блокнота", "start": "2027-01-01", "end": "2027-01-02"}]}');
  check('IO-IMP-5', 'файл с BOM (сохранён в Блокноте) импортируется', imp.toasts.some((x) => /Импортировано поездок: 1/.test(x)), '«Импортировано поездок: 1»', JSON.stringify(imp.toasts));
  imp = await importJson('{"trips": []}');
  s = await st();
  check('IO-IMP-6', 'пустой список поездок импортируется в пустую главную', s.trips.length === 0 && (await exists('.container > .card.empty')), 'пустая главная', `${s.trips.length} поездок; ${JSON.stringify(imp.toasts)}`);
  imp = await importJson('{"trips": [{}]}');
  const cardTitle = (await text('.trip-card h3')) || '';
  check('IO-IMP-7', 'поездка без названия получает запасное имя', imp.toasts.some((x) => /Импортировано поездок: 1/.test(x)) && cardTitle.trim() !== '', '«Без названия» в карточке', `заголовок карточки="${cardTitle}"`);
  await shot('06-import-unnamed');

  // Вложенные сущности без id
  imp = await importJson(JSON.stringify({ trips: [{ id: 'noid', name: 'Без id', start: '2027-03-20', end: '2027-03-20', places: [{ name: 'Место без id', day: 0, lat: 35.7, lng: 139.7 }], expenses: [{ name: 'Расход без id', amount: 5, category: 'food' }] }] }));
  await go('#/trip/noid/itinerary');
  const dataId = await page.evaluate(`document.querySelector('.item').dataset.id`);
  await click('.item [data-action="edit-place"]');
  await sleep(300);
  let editResult = 'окно не открылось';
  if (await exists('form[data-form="place"]')) {
    await fill('form[data-form="place"]', { name: 'Переименовано' });
    await submit('form[data-form="place"]');
    await sleep(900);
    editResult = 'окно открылось';
  }
  const namesAfter = await texts('.item .name .linklike');
  check('IO-IMP-8', 'у импортированных мест без id редактирование работает (не плодит дубли)', namesAfter.join() === 'Переименовано', 'одно место с новым именем', `data-id="${dataId}"; ${editResult}; места=${JSON.stringify(namesAfter)}`);

  // ===== Хранилище: повреждённые данные =================================
  await page.evaluate(`localStorage.setItem('tripper.v1', '{not json')`);
  await reload();
  await sleep(2500);
  const stuck = await page.evaluate(`({ loading: !!document.querySelector('#app .loading'), text: document.querySelector('#app').textContent.trim().slice(0, 120) })`);
  check('STO-1', 'повреждённый localStorage: приложение сообщает об ошибке и предлагает восстановиться', !stuck.loading && !/Загрузка/.test(stuck.text), 'сообщение об ошибке и кнопка «Повторить» / «Сбросить»', JSON.stringify(stuck));
  await shot('06-storage-corrupted');

  // «Повторить» — это перезагрузка: пока данные повреждены, экран ошибки остаётся; после исправления — загрузка.
  await click('[data-action="retry-load"]');
  await sleep(2200);
  check('STO-1a', '«Повторить» на всё ещё повреждённых данных оставляет экран ошибки и ничего не записывает', (await exists('[data-action="retry-load"]')) && (await page.evaluate(`localStorage.getItem('tripper.v1')`)) === '{not json', 'экран ошибки на месте, хранилище не тронуто', await page.evaluate(`localStorage.getItem('tripper.v1')`));
  await page.evaluate(`localStorage.setItem('tripper.v1', ${JSON.stringify(JSON.stringify({ version: 1, trips: [mkTrip({ id: 't_ok', name: 'Восстановленная' })] }))})`);
  await click('[data-action="retry-load"]');
  await sleep(2200);
  check('STO-1b', '«Повторить» после восстановления хранилища загружает приложение с данными', (await exists('.trip-card')) && !/Не удалось загрузить/.test(await text('#app')), 'главная с поездкой «Восстановленная»', await text('#app .hero p'));

  await page.evaluate(`localStorage.setItem('tripper.v1', '{"foo": 1}')`);
  await reload();
  await sleep(2200);
  const after = await page.evaluate(`localStorage.getItem('tripper.v1') || ''`);
  const toastOverwrite = await texts('.toast');
  check('STO-2', 'состояние без списка поездок не перезаписывается примером молча', !/Токио за 5 дней/.test(after), 'предупреждение, что сохранённые данные не распознаны (без перезаписи)', `в хранилище теперь пример поездки: ${/Токио за 5 дней/.test(after)}; toasts=${JSON.stringify(toastOverwrite)}`);
  // «Начать заново» — отдельное осознанное действие: только после подтверждения данные заменяются пустым списком.
  await click('[data-action="reset-state"]');
  await sleep(300);
  const resetPrompt = await text('.modal');
  await click('[data-action="close-modal"]');
  await sleep(1500);
  check('STO-2a', '«Начать заново» требует подтверждения; «Отмена» ничего не записывает', /заменены/.test(resetPrompt) && /нельзя отменить/i.test(resetPrompt) && (await page.evaluate(`localStorage.getItem('tripper.v1')`)) === '{"foo": 1}', 'предупреждение о замене, хранилище прежнее', `dlg="${resetPrompt.trim()}"`);
  await click('[data-action="reset-state"]');
  await sleep(300);
  await click('[data-action="confirm-yes"]');
  await sleep(1500);
  check('STO-2b', 'подтверждённый сброс сохраняет пустой список поездок', (await page.evaluate(`localStorage.getItem('tripper.v1')`)) === '{"version":1,"trips":[]}' && (await exists('.container > .card.empty')), '{"version":1,"trips":[]} и пустая главная', await page.evaluate(`localStorage.getItem('tripper.v1')`));
  await click('[data-action="new-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { name: 'После сброса', start: '2027-05-01', end: '2027-05-03' });
  await submit('form[data-form="trip"]');
  await sleep(1500);
  check('STO-2c', 'после сброса приложение работает: новая поездка создаётся и открывается', (await exists('.trip-hero')) && /После сброса/.test(await text('.trip-hero h1')), 'поездка «После сброса» открыта', await text('.trip-hero h1'));

  // ===== Отказ записи (квота / приватный режим) =========================
  await boot({ version: 1, trips: [mkTrip({ id: 't_s' })] });
  await go('#/trip/t_s/notes');
  await click('[data-action="add-note"]');
  await sleep(1400);
  const ctrl = await status();
  check('STO-3', 'контроль: обычное сохранение завершается статусом «Сохранено»', ctrl.cls.includes('ok') && /Сохранено/.test(ctrl.text), '«Сохранено»', JSON.stringify(ctrl));
  await page.evaluate(`window.__origSetItem = Storage.prototype.setItem; window.__attempts = []; window.__errorToasts = 0;
    Storage.prototype.setItem = function () { window.__attempts.push(Date.now()); throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast') && /Не удалось сохранить/.test(n.textContent)) window.__errorToasts++; }).observe(document.querySelector('#toast-root'), { childList: true });`);
  await page.fill('.note-title', 'Изменение при исчерпанной квоте');
  await sleep(3000);
  const fail1 = await status();
  const toastFail = (await texts('.toast')).join(' | ');
  check('STO-4', 'при отказе записи видно сообщение об ошибке сохранения', fail1.cls.includes('error') || /ошибк/i.test(fail1.text) || /не удалось сохранить/i.test(toastFail), 'статус «Ошибка сохранения» и/или тост «Не удалось сохранить…»', `${JSON.stringify(fail1)} toasts="${toastFail}"`);
  // Повторы не долбят хранилище: пауза растёт (2 с → 4 с), сообщение об ошибке показывается один раз.
  await sleep(6500);
  const attempts = await page.evaluate('window.__attempts');
  const gaps = attempts.slice(1).map((t, i) => t - attempts[i]);
  check('STO-4a', 'повторы идут с растущей паузой, сообщение об ошибке — один раз', attempts.length === 3 && gaps[0] >= 1900 && gaps[1] >= 3900 && (await page.evaluate('window.__errorToasts')) === 1, 'три попытки за 9,5 с, паузы 2 и 4 с, один тост', `попыток=${attempts.length} паузы=${JSON.stringify(gaps)} тостов=${await page.evaluate('window.__errorToasts')}`);
  // Пока правки не сохранены, уход со страницы должен переспрашивать — иначе они пропадут молча.
  const askFailed = await askOnLeave();
  check('STO-4b', 'пока правки не сохранены, уход со страницы переспрашивает', askFailed === true, 'подтверждение ухода запрошено', `defaultPrevented=${askFailed}`);
  // Хранилище починили и снова что-то меняют — сохранение должно продолжиться.
  await page.evaluate(`Storage.prototype.setItem = window.__origSetItem;`);
  await page.evaluate(`(() => { const t = document.querySelector('.note-title'); t.value = 'После восстановления'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(3500);
  const fail2 = await status();
  const stored = await page.evaluate(`localStorage.getItem('tripper.v1')`);
  check('STO-5', 'после восстановления хранилища изменения сохраняются', fail2.cls.includes('ok') && /После восстановления/.test(stored || ''), 'статус «Сохранено», заметка в хранилище', `${JSON.stringify(fail2)}; в хранилище: ${/После восстановления/.test(stored || '')}`);
  await shot('06-storage-quota');

  // Уход со страницы раньше автосохранения: правка не теряется (обработчики pagehide / beforeunload).
  await reload();
  await sleep(600);
  await go('#/trip/t_s/notes');
  await click('[data-action="add-note"]');
  await page.evaluate(`(() => { const t = document.querySelector('.note-title'); t.value = 'Успел ввести перед закрытием'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.goto('about:blank');
  await sleep(600);
  await page.goto(BASE + '#/');
  await sleep(2200);
  const flushed = JSON.parse(await page.evaluate(`localStorage.getItem('tripper.v1')`));
  check('STO-FLUSH', 'уход со страницы сразу после ввода сохраняет правку', flushed.trips[0].notes.some((n) => n.title === 'Успел ввести перед закрытием'), 'заметка в хранилище', JSON.stringify(flushed.trips[0].notes.map((n) => n.title)));
  // Когда хранилище работает, вопрос не нужен: правка сохраняется тут же, синхронно.
  await go('#/trip/t_s/notes');
  await page.evaluate(`(() => { const t = document.querySelector('.note-title'); t.value = 'Правка перед уходом'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const askOk = await askOnLeave();
  await sleep(400);
  const keptOnLeave = /Правка перед уходом/.test(await page.evaluate(`localStorage.getItem('tripper.v1')`) || '');
  check('STO-FLUSH-ask', 'когда хранилище работает, уход со страницы не переспрашивает: правка сохраняется сама', askOk === false && keptOnLeave, 'без вопроса, правка в хранилище', `defaultPrevented=${askOk}; в хранилище: ${keptOnLeave}`);

  // ===== Две вкладки ====================================================
  // Перезагружаемся для независимой проверки гонки вкладок.
  await reload();
  await go('#/trip/t_s/notes');
  const tabB = await page.context().newPage();
  try {
    await tabB.goto(BASE + '#/trip/t_s/notes');
    await sleep(2500);
    // Вкладка A меняет заметку, вкладка B (с устаревшим состоянием) добавляет свою.
    await page.evaluate(`(() => { const t = document.querySelector('.note-title'); t.value = 'Правка из вкладки A'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(3000); // фоновая вкладка: таймеры замедлены, автосохранение приходит позже
    const inA = /Правка из вкладки A/.test(await page.evaluate(`localStorage.getItem('tripper.v1')`));
    await tabB.evaluate(`document.querySelector('[data-action="add-note"]').click()`);
    await sleep(1400);
    const final = await page.evaluate(`localStorage.getItem('tripper.v1')`);
    info('TAB-1', 'две вкладки: правка A сохранена, затем B добавила заметку', `правка A была сохранена: ${inA}; осталась в хранилище после сохранения B: ${/Правка из вкладки A/.test(final)}`);
  } finally { await tabB.close(); }
} catch (e) { crash('IO-98', 'io/storage suite', e); }

// ===== Режим google.script.run ===========================================
try {
  await page.addInitScript(GAS_MOCK);
  // Сервер отвечает как Code.gs при повреждённом листе: {state: null, error: …}
  const corrupted = JSON.stringify({ state: null, meta: { storage: 'google-sheets', sheetUrl: 'https://docs.google.com/mock', serviceUrl: '' }, error: 'Сохранённые данные повреждены и не могут быть прочитаны.' });
  await bootGas({ loadRaw: corrupted }, 'ЭТО ЦЕННЫЕ ДАННЫЕ ПОЛЬЗОВАТЕЛЯ, КОТОРЫЕ НЕ УДАЛОСЬ РАЗОБРАТЬ');
  const g1 = await page.evaluate(`({ calls: window.__gas.calls, toasts: Array.from(document.querySelectorAll('.toast')).map((e) => e.textContent), store: localStorage.getItem('__gas_store'), cards: document.querySelectorAll('.trip-card').length })`);
  check('GAS-1', 'повреждённые данные на сервере: ошибка показана, пример не перезаписывает данные', !g1.calls.includes('apiSaveState') && g1.toasts.some((x) => /повреждены/i.test(x)), 'сообщение об ошибке чтения; сохранение примера поверх повреждённых данных НЕ выполняется', `calls=${JSON.stringify(g1.calls)} toasts=${JSON.stringify(g1.toasts)} store="${String(g1.store).slice(0, 70)}…" cards=${g1.cards}`);

  await bootGas({ loadFail: true });
  const g2 = await page.evaluate(`({ app: document.querySelector('#app').textContent.replace(/\\s+/g, ' ').trim().slice(0, 160), retry: !!document.querySelector('#app .btn') })`);
  check('GAS-2', 'сервер недоступен при загрузке: понятная ошибка и кнопка «Повторить»', g2.retry && /Не удалось загрузить/.test(g2.app), '«Не удалось загрузить данные…» + «Повторить»', JSON.stringify(g2));

  await bootGas({ failSave: true });
  await must(click('.trip-card'));
  await sleep(500);
  await must(click('[data-action="add-place"][data-day=""]'));
  await sleep(250);
  await must(fill('form[data-form="place"]', { name: 'Проверка повтора', lat: '35.7', lng: '139.7' }));
  await must(submit('form[data-form="place"]'));
  await sleep(2500);
  const g3a = await status();
  const attempts = await page.evaluate(`window.__gas.calls.filter((c) => c === 'apiSaveState').length`);
  check('GAS-3', 'отказ сервера при сохранении: статус ошибки', g3a.cls.includes('error') && /Ошибка сохранения/.test(g3a.text), '«Ошибка сохранения · повтор через N с»', `${JSON.stringify(g3a)} попыток сохранения: ${attempts}`);
  // Сервер не принимает сохранение: уход со страницы переспрашивает, иначе правки из повтора пропадут (CR-2).
  const askGas = await askOnLeave();
  check('GAS-3a', 'пока сервер не принимает сохранение, уход со страницы переспрашивает', askGas === true, 'подтверждение ухода запрошено', `defaultPrevented=${askGas}`);
  await page.evaluate(`localStorage.setItem('__gas_cfg', JSON.stringify({}))`);
  await must(click('[data-action="add-place"][data-day=""]'));
  await sleep(250);
  await must(fill('form[data-form="place"]', { name: 'После восстановления', lat: '35.71', lng: '139.71' }));
  await must(submit('form[data-form="place"]'));
  await sleep(3000);
  const g3b = await status();
  // Место добавлено в открытую поездку: её и ищем на сервере (порядок поездок в хранилище на проверку не влияет).
  const persisted = await page.evaluate(`(JSON.parse(localStorage.getItem('__gas_store')).trips.find((t) => location.hash.includes(t.id)) || { places: [] }).places.map((p) => p.name)`);
  check('GAS-4', 'после восстановления сервера данные уходят на сервер', g3b.cls.includes('ok') && persisted.includes('Проверка повтора') && persisted.includes('После восстановления'), 'статус «Сохранено», оба места на сервере', `${JSON.stringify(g3b)} на сервере: ${JSON.stringify(persisted)}`);
  const askSaved = await askOnLeave();
  check('GAS-4a', 'когда всё сохранено, уход со страницы не переспрашивает', askSaved === false, 'без подтверждения ухода', `defaultPrevented=${askSaved}`);
  await shot('06-gas-mode');
  // Headless Chrome без действия пользователя не показывает диалог ухода и пишет об этом в журнал; сам запрос проверен выше (GAS-3a, GAS-4a).

} catch (e) { crash('IO-97', 'gas suite', e); }

// ===== Бэкенд Code.gs на моках: что реально возвращается при повреждённом листе =
try {
  const rows = [['key', 'chunk', 'data', 'updatedAt'], ['default', 0, '~{"trips":[{"name":"Ценная', new Date().toISOString()]];
  const calls = [];
  const sheet = {
    getLastRow: () => rows.length,
    getRange: (r, c, nr, nc) => ({
      getValues() { calls.push('read'); return rows.slice(r - 1, r - 1 + nr).map((x) => x.slice(c - 1, c - 1 + nc)); },
      setValues(values) { calls.push('write'); rows.splice(r - 1, nr, ...values); }
    }),
    getParent: () => ({ getUrl: () => 'https://docs.google.com/mock' })
  };
  const identity = googleIdentity();
  const sandbox = {
    Session: identity.Session,
    Utilities: identity.Utilities,
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'ss1', setProperty() {} }) },
    LockService: { getScriptLock: () => ({ waitLock() { calls.push('lock'); }, releaseLock() { calls.push('unlock'); } }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }), flush() { calls.push('flush'); } },
    ScriptApp: { getIdentityToken: identity.getIdentityToken, getService: () => ({ getUrl: () => '' }) },
    JSON, Date, String, Number, Error, Math
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(new URL('../../src/Code.gs', import.meta.url), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'Code.gs' });
  vm.runInContext(fs.readFileSync(new URL('../../src/Workspace.gs', import.meta.url), 'utf8'), sandbox, { filename: 'Workspace.gs' });
  const resp = JSON.parse(sandbox.apiLoadState());
  check('BE-1', 'повреждённый лист возвращает ошибку чтения', resp.state === null && /повреждены/i.test(resp.error), 'state=null и error', JSON.stringify(resp));
  sandbox.apiSaveState('{"trips":[]}');
  const expected = 'lock,read,unlock,lock,write,flush,unlock';
  check('BE-2', 'чтение и запись используют LockService до окончания операции', calls.join() === expected, expected, calls.join());
} catch (e) { crash('IO-96', 'backend probe', e); }

await finish('06-io-storage');
