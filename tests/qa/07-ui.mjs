// Навигация, меню, модальные окна, длинные строки, мобильная раскладка, печать.
// Usage: node tests/qa/07-ui.mjs
import { open, boot, finish, check, info, crash, click, realClick, fill, submit, go, sleep, shot, text, texts, count, exists, saved, reload, viewport, page, mkTrip, mkPlace, item } from './lib.mjs';

const nb = (s) => String(s).replace(/\u00a0|\u202f/g, ' ').replace(/\s+/g, ' ').trim();
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
const TABS = ['itinerary', 'map', 'budget', 'packing', 'bookings', 'notes'];
// Клик настоящей мышью в заданной точке элемента (offset от левого верхнего угла).
const clickAt = async (selector, dx, dy) => {
  const p = await page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + ${dx}, y: r.top + ${dy} }; })()`);
  await page.mouse.click(p.x, p.y);
  await sleep(250);
};
const scaleNow = () => (process.env.QA_TRACE ? page.evaluate(`window.visualViewport.scale + '/' + Math.round(window.visualViewport.width) + '@' + window.innerWidth + ' active=' + document.activeElement.tagName + ' ' + location.hash`) : Promise.resolve(''));
const overflow = (screenW) => page.evaluate(`({ x: Math.max(document.documentElement.scrollWidth, window.innerWidth) > ${Number(screenW)} + 1, by: Math.max(document.documentElement.scrollWidth, window.innerWidth) - ${Number(screenW)}, w: window.innerWidth })`);
const exp = (o = {}) => Object.assign({ id: 'e' + Math.random().toString(36).slice(2, 7), name: 'Расход', category: 'food', amount: 100, currency: 'RUB', date: '2027-03-21', paidBy: '', split: 1, note: '' }, o);
const bkg = (o = {}) => Object.assign({ id: 'b' + Math.random().toString(36).slice(2, 7), type: 'hotel', title: 'Отель', start: '2027-03-20T15:00', end: '2027-03-22T11:00', address: 'Сибуя, Токио', lat: 35.6585, lng: 139.7005, confirmation: 'ABC123', url: 'https://example.com', cost: 42000, currency: 'RUB', notes: '' }, o);

function richTrip(o = {}) {
  const places = [];
  for (let d = 0; d < 5; d++) for (let i = 0; i < 3; i++) places.push(mkPlace(d * 3 + i + 1, { name: ['Сибуя', 'Синдзюку', 'Асакуса', 'Одайба', 'Уэно'][d] + ' — место ' + (i + 1), address: 'Токио, район ' + (d + 1), day: d, time: (10 + i * 3) + ':00', lat: 35.65 + d * 0.02 + i * 0.004, lng: 139.70 + d * 0.01, category: ['sight', 'food', 'activity'][i], cost: i === 2 ? 1500 : null }));
  places.push(mkPlace(20, { name: 'Идея на будущее', day: null, lat: 35.71, lng: 139.75 }));
  return mkTrip(Object.assign({ id: 't_r', name: 'Токио за 5 дней', start: '2027-03-20', end: '2027-03-24', budget: 150000, places,
    expenses: [exp({ name: 'Перелёт', category: 'flight', amount: 72000, split: 2, paidBy: 'Я' }), exp({ name: 'Отель', category: 'stay', amount: 42000 }), exp({ name: 'Транспорт', category: 'transport', amount: 2500 }), exp({ name: 'Ужин', category: 'food', amount: 3200.5 })],
    checklists: [{ id: 'c1', name: 'Документы', items: [{ id: 'i1', text: 'Паспорт', done: true }, { id: 'i2', text: 'Виза', done: false }] }, { id: 'c2', name: 'Техника', items: [{ id: 'i3', text: 'Зарядка', done: false }, { id: 'i4', text: 'Пауэрбанк', done: true }, { id: 'i5', text: 'Кабели', done: true }] }],
    bookings: [bkg(), bkg({ type: 'flight', title: 'S7 1234 Москва → Токио', start: '2027-03-20T09:30', end: '2027-03-20T19:10', address: 'Шереметьево → Нарита', lat: null, lng: null }), bkg({ type: 'restaurant', title: 'Ресторан', start: '2027-03-21T19:00', end: '', address: 'Гиндза' })],
    notes: [{ id: 'n1', title: 'Транспорт', text: 'Suica можно пополнить в аэропорту.' }, { id: 'n2', title: 'Билеты', text: 'Shibuya Sky — покупать за 2–3 недели.' }] }, o));
}
const longTrip = () => {
  const W = 'Д'.repeat(160);
  return richTrip({ name: 'Поездка ' + W, destination: W, places: [mkPlace(1, { name: 'Место ' + W, address: W, notes: W, day: 0 }), mkPlace(2, { name: 'Обычное место', day: 0 })],
    expenses: [exp({ name: 'Расход ' + W, paidBy: W, note: W })], checklists: [{ id: 'c9', name: 'Список ' + W, items: [{ id: 'i9', text: 'Пункт ' + W, done: false }] }],
    bookings: [bkg({ title: 'Бронь ' + W, confirmation: W, address: W, notes: W })], notes: [{ id: 'n9', title: W, text: W }] });
};

try {
  await open();

  // ===== Маршруты ========================================================
  await boot({ version: 1, trips: [richTrip()] });
  check('UI-BASE', 'заголовок вкладки и язык документа', (await page.evaluate('document.title')) === 'Tripper — планировщик путешествий' && (await page.evaluate('document.documentElement.lang')) === 'ru', 'title и lang="ru"', `${await page.evaluate('document.title')} / ${await page.evaluate('document.documentElement.lang')}`);
  await page.evaluate(`location.hash = '#/trip/no-such-trip/itinerary'`);
  await sleep(500);
  check('NAV-1', 'ссылка на несуществующую поездку открывает главную', (await exists('.hero')) && (await count('.trip-card')) === 1, 'главная со списком поездок', `home=${await exists('.hero')} hash=${await page.evaluate('location.hash')}`);
  await go('#/trip/t_r/no-such-tab');
  check('NAV-2', 'неизвестная вкладка открывает маршрут', (await exists('.section-head h2')) && /Маршрут по дням/.test(await text('.section-head h2')), 'вкладка «Маршрут»', await text('.section-head h2'));
  await page.evaluate(`location.hash = '#/trip/t_r/budget'`);
  await reload();
  await sleep(500);
  check('NAV-3', 'прямая ссылка на вкладку работает после перезагрузки', /Бюджет/.test(await text('.section-head h2')), 'вкладка «Бюджет»', await text('.section-head h2'));
  await realClick('[data-action="go-home"]');
  check('NAV-4', 'кнопка «Назад» в шапке ведёт на главную', (await exists('.hero')) && (await page.evaluate('location.hash')) === '#/', 'главная, hash #/', `home=${await exists('.hero')} hash=${await page.evaluate('location.hash')}`);
  await realClick('.trip-card');
  await sleep(500);
  await realClick('.brand');
  await sleep(400);
  check('NAV-5', 'клик по логотипу ведёт на главную', (await exists('.hero')) && (await page.evaluate('location.hash')) === '#/', 'главная', `home=${await exists('.hero')} hash=${await page.evaluate('location.hash')}`);

  // ===== Ссылки href="#" с действием ====================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_nb' })] });
  await go('#/trip/t_nb/budget');
  await realClick('a[data-action="edit-trip"]');
  const l1 = { modal: await exists('form[data-form="trip"]'), hash: await page.evaluate('location.hash'), home: await exists('.hero') };
  await fill('form[data-form="trip"]', { budget: '200000' });
  await realClick('form[data-form="trip"] [type="submit"]');
  await sleep(600);
  check('MOD-SUBMIT', 'клик по кнопке сохраняет настройки', !(await exists('.modal')) && /200\s*000/.test(await text('.budget-grid')), 'окно закрыто, бюджет обновлён', await text('.budget-grid'));
  const l1b = { hash: await page.evaluate('location.hash'), home: await exists('.hero'), budgetTab: /Бюджет/.test(await text('.section-head h2') || '') };
  check('LINK-1', '«задать» (бюджет) открывает настройки, не покидая вкладку', l1.modal && !l1.home && !l1b.home && l1b.budgetTab, 'окно настроек поверх бюджета; после сохранения — снова бюджет', `после клика: hash="${l1.hash}" главная=${l1.home}; после сохранения: hash="${l1b.hash}" главная=${l1b.home}`);
  await shot('07-link-budget-after-save');

  await boot({ version: 1, trips: [mkTrip({ id: 't_nd', start: '', end: '' })] });
  await go('#/trip/t_nd/itinerary');
  await realClick('a[data-action="edit-trip"]');
  const l2 = { modal: await exists('form[data-form="trip"]'), home: await exists('.hero') };
  await fill('form[data-form="trip"]', { start: '2027-05-01', end: '2027-05-03' });
  await submit('form[data-form="trip"]');
  await sleep(600);
  check('LINK-2', '«Задать даты» открывает настройки, не покидая поездку', l2.modal && !l2.home && !(await exists('.hero')), 'окно настроек поверх маршрута; после сохранения — маршрут с 3 днями', `после клика: главная=${l2.home}; после сохранения: главная=${await exists('.hero')} hash="${await page.evaluate('location.hash')}"`);

  // ===== Меню ============================================================
  await boot({ version: 1, trips: [richTrip()] });
  await click('.trip-card');
  await sleep(400);
  const vis = () => page.evaluate(`!document.querySelector('#menu').hidden`);
  await realClick('[data-action="toggle-menu"]');
  const m1 = await vis();
  await realClick('[data-action="toggle-menu"]');
  const m2 = await vis();
  check('MENU-1', 'кнопка «⋯» открывает и закрывает меню', m1 && !m2, 'открыто → закрыто', `${m1} → ${m2}`);
  await realClick('[data-action="toggle-menu"]');
  await realClick('.trip-hero h1');
  const m3 = await vis();
  check('MENU-2', 'клик вне меню закрывает его', !m3, 'закрыто', `открыто=${m3}`);
  await click('[data-action="toggle-menu"]');
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await page.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  const m4 = await vis();
  check('MENU-3', 'Escape закрывает меню', !m4, 'закрыто', m4 ? 'открыто' : 'закрыто');
  const items = await texts('#menu button, #menu a');
  check('MENU-4', 'состав меню в локальном режиме', items.length === 4 && items.some((x) => /Экспорт/.test(x)) && items.some((x) => /Импорт/.test(x)) && items.some((x) => /Печать/.test(x)) && items.some((x) => /Дублировать/.test(x)), 'экспорт, импорт, печать, дублировать', items.join(' | '));

  // ===== Модальные окна ==================================================
  await click('[data-action="add-place"][data-day="0"]');
  await sleep(300);
  await fill('form[data-form="place"]', { name: 'Важная информация, которую я долго набирал', notes: 'и заметка тоже' });
  await clickAt('.modal-back', 12, 12);
  await sleep(300);
  const mod1 = { open: await exists('form[data-form="place"]'), ask: await exists('#confirm-root [data-action="dismiss-overlay"]'), text: await text('#confirm-root') };
  check('MOD-1a', 'клик по фону с введёнными данными переспрашивает и не закрывает окно', mod1.open && mod1.ask && /Отменить ввод/.test(mod1.text), 'форма остаётся, сверху вопрос «Отменить ввод?»', JSON.stringify(mod1));
  await click('#confirm-root [data-action="dismiss-overlay"]');
  await sleep(200);
  const keptName = await page.evaluate(`document.querySelector('form[data-form="place"] [name=name]').value`);
  check('MOD-1b', '«Вернуться к редактированию» снимает вопрос, ввод сохранён', (await exists('form[data-form="place"]')) && !(await exists('#confirm-root .modal')) && keptName === 'Важная информация, которую я долго набирал', 'форма с прежним текстом', JSON.stringify(keptName));
  await page.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);
  const escAsk = await exists('#confirm-root [data-action="dismiss-overlay"]');
  await click('#confirm-root [data-action="dismiss-overlay-yes"]');
  await sleep(300);
  check('MOD-1c', 'Escape с введёнными данными переспрашивает; «Отменить ввод» закрывает окно', escAsk && !(await exists('form[data-form="place"]')) && !(await exists('#confirm-root .modal')), 'вопрос → окно закрыто', `вопрос=${escAsk}`);
  await click('[data-action="add-place"][data-day="0"]');
  await sleep(300);
  await clickAt('.modal-back', 12, 12);
  await sleep(300);
  check('MOD-1d', 'клик по фону у окна без ввода закрывает его сразу', !(await exists('.modal')) && !(await exists('#confirm-root .modal')), 'закрыто без вопросов');
  await click('[data-action="add-place"][data-day="0"]');
  await sleep(300);
  await page.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);
  check('MOD-2', 'Escape закрывает модальное окно', !(await exists('form[data-form="place"]')) && (await page.evaluate('document.body.style.overflow')) === '', 'окно закрыто, прокрутка возвращена', `open=${await exists('form[data-form="place"]')} overflow="${await page.evaluate('document.body.style.overflow')}"`);

  // Enter в поле поиска не отправляет форму
  await click('[data-action="add-place"][data-day="0"]');
  await sleep(300);
  await page.evaluate(`(() => { const i = document.querySelector('#place-search'); i.value = 'Сибуя'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
  await sleep(300);
  check('MOD-3', 'Enter в поле поиска не отправляет форму места', (await exists('form[data-form="place"]')) && (await page.evaluate(`document.querySelector('form[data-form="place"] [name=name]').value`)) === '' && (await count('.day .item')) === 16, 'окно открыто, название не заполнено', `open=${await exists('form[data-form="place"]')} items=${await count('.day .item')}`);
  await closeModalIfAny();

  // Тосты исчезают
  await go('#/');
  await click('[data-action="new-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { name: 'Тост' });
  await submit('form[data-form="trip"]');
  await sleep(300);
  const tNow = await count('.toast');
  await sleep(3200);
  const tLater = await count('.toast');
  check('TOAST-1', 'уведомление исчезает само через ~3 с', tNow >= 1 && tLater === 0, 'тост показан и убран', `${tNow} → ${tLater}`);
  await closeModalIfAny();

  // ===== Длинные неразрывные строки (desktop) ============================
  await boot({ version: 1, trips: [longTrip()] });
  const longFails = [];
  for (const [viewName, hash] of [['home', '#/'], ...TABS.map((t) => [t, `#/trip/t_r/${t}`])]) {
    await go(hash);
    await sleep(viewName === 'map' ? 3500 : 400);
    const o = await overflow(1380);
    if (o.x) longFails.push(`${viewName}(+${o.by}px)`);
    if (viewName === 'itinerary') await shot('07-long-itinerary');
  }
  check('LONG-1', 'длинные слова без пробелов (160 символов) не включают горизонтальную прокрутку', longFails.length === 0, 'текст переносится или обрезается на всех вкладках', `прокрутка на: ${longFails.join(', ') || '— нет'}`);
  // Окно подтверждения и уведомления живут вне .container — слово должно переноситься и там.
  await go('#/trip/t_r/itinerary');
  await click('[data-action="delete-trip"]');
  await sleep(300);
  const dlg = await page.evaluate(`(() => { const m = document.querySelector('.modal'); return { scroll: m.scrollWidth, client: m.clientWidth, doc: document.documentElement.scrollWidth }; })()`);
  check('LONG-2', 'слово без пробелов переносится и в окне подтверждения', dlg.scroll <= dlg.client + 1 && dlg.doc <= 1380, 'без горизонтальной прокрутки в окне', JSON.stringify(dlg));
  await click('#modal-root [data-action="close-modal"]');

  // ===== Мобильная раскладка =============================================
  await boot({ version: 1, trips: [richTrip(), richTrip({ id: 't_r2', name: 'Грузия' })] });
  // От широкой к узкой: так масштаб страницы не «запоминается» от перелива на узких экранах.
  const WIDTHS = [901, 900, 768, 600, 480, 414, 390, 375, 360, 320];
  for (const w of WIDTHS) {
    await viewport(w, w <= 500 ? 740 : 900, w <= 900, 1);
    await reload(); // meta viewport применяется при загрузке документа — перезагружаем после смены размера
    const vm0 = await page.evaluate(`({ inner: window.innerWidth, doc: document.documentElement.scrollWidth, vv: window.visualViewport ? [Math.round(window.visualViewport.width), window.visualViewport.scale] : null, mq: matchMedia('(max-width:900px)').matches })`);
    const fails = [];
    for (const [viewName, hash] of [['home', '#/'], ...TABS.map((t) => [t, `#/trip/t_r/${t}`])]) {
      await go(hash);
      await sleep(viewName === 'map' ? 3500 : 450);
      const o = await overflow(w);
      if (o.x) fails.push(`${viewName}(+${o.by}px)`);
      if (process.env.QA_TRACE) console.log('TRACE ' + w + ' ' + viewName + ': ' + await scaleNow());
      if (w === 375) await shot(`07-mobile-375-${viewName}`);
      if (w === 768 && viewName === 'itinerary') await shot('07-tablet-768-itinerary');
      if (w === 900 && viewName === 'map') await shot('07-tablet-900-map');
    }
    const nav = await page.evaluate(`(() => { const s = document.querySelector('.side'); const r = s.getBoundingClientRect(); const links = Array.from(s.querySelectorAll('a')).map((a) => ({ t: a.textContent.trim(), w: Math.round(a.getBoundingClientRect().width), clipped: a.scrollWidth > a.clientWidth + 1 })); const o = s.style.width; s.style.width = 'min-content'; const minW = Math.round(s.getBoundingClientRect().width); s.style.width = o; return { fixed: getComputedStyle(s).position, h: Math.round(r.height), bottom: Math.round(r.bottom), minW, over: s.scrollWidth > ${w} + 1, labels: links }; })()`);
    check(`MOB-${w}`, 'экран указанной ширины: все вкладки и нижняя навигация помещаются без горизонтальной прокрутки', fails.length === 0 && !nav.over && nav.labels.length === 6 && nav.labels.every((l) => !l.clipped), 'прокрутки нет, нижняя навигация целиком на экране', `прокрутка на: ${fails.join(', ') || '— нет'}; нижняя навигация: ${nav.over ? `шире экрана (минимум ${nav.minW} px)` : 'помещается'}; подписи: ${nav.labels.filter((l) => l.clipped).map((l) => l.t).join(', ') || 'не обрезаны'}`);
    if (w === 375) {
      info('MOB-METRICS', 'метрики окна на 375 px (внутренняя ширина, ширина документа, visualViewport, mobile-медиазапрос)', JSON.stringify(vm0));
      check('MOB-NAV', 'нижняя навигация: 6 подписей, помещаются, не обрезаны', nav.fixed === 'fixed' && nav.labels.length === 6 && nav.labels.every((l) => !l.clipped) && nav.h < 90 && !nav.over, 'fixed снизу, 6 читаемых подписи', JSON.stringify(nav));
      await go('#/trip/t_r/budget');
      await page.evaluate('window.scrollTo(0, document.body.scrollHeight)');
      await sleep(300);
      const covered = await page.evaluate(`(() => { const navTop = document.querySelector('.side').getBoundingClientRect().top; const rows = Array.from(document.querySelectorAll('.row-item')); const last = rows[rows.length - 1]; return last.getBoundingClientRect().bottom > navTop; })()`);
      check('MOB-COVER', 'нижняя навигация не закрывает последний элемент списка', !covered, 'последний расход виден полностью', `закрыт=${covered}`);
      await click('[data-action="add-expense"]');
      await sleep(350);
      const modal = await page.evaluate(`(() => { const m = document.querySelector('.modal'); const r = m.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: window.innerWidth, h: window.innerHeight, scroll: m.scrollHeight > m.clientHeight }; })()`);
      check('MOB-MODAL', 'модальное окно помещается в экран и прокручивается', modal.left >= 0 && modal.right <= modal.w && modal.top >= 0 && modal.bottom <= modal.h, 'окно в пределах экрана', JSON.stringify(modal));
      await shot('07-mobile-375-modal');
      await closeModalIfAny();
    }
  }
  // Данные из отчёта о тестировании (BUGS.md, TRP-04): длинные название, адрес и заметка у места —
  // на них вкладке нужно было 705 px. Проверяем, что кнопки и название остаются на экране.
  await boot({ version: 1, trips: [richTrip({ places: [
    mkPlace(1, { name: 'Сибуя — встреча у статуи Хатико', address: 'Сибуя, Токио, Япония', notes: 'Встреча у статуи Хатико у станции', time: '16:30', cost: 2500 }),
    mkPlace(2, { name: 'Статуя Хатико', address: 'Сибуя, Токио, Япония', notes: 'Встреча у статуи Хатико у станции', time: '16:45', day: 0, lat: 35.6586, lng: 139.7016 }),
    mkPlace(3, { name: 'Итиран рамэн', address: 'Сибуя, Токио, Япония', notes: 'Встреча у статуи Хатико у станции', time: '18:30', day: 0, lat: 35.6612, lng: 139.6998 })
  ] })] });
  for (const w of [320, 414, 480]) {
    await viewport(w, 740, true, 1);
    await reload();
    for (const tab of ['itinerary', 'budget']) {
      await go(`#/trip/t_r/${tab}`);
      await sleep(450);
      const r = await page.evaluate(`(() => {
        const w = ${w}, right = (s) => { const el = document.querySelector(s); return el ? Math.round(el.getBoundingClientRect().right) : -1; };
        return { doc: document.documentElement.scrollWidth, main: Math.round(document.querySelector('.layout > main').getBoundingClientRect().right),
          name: Math.round(document.querySelector('.item .main, .row-item .main').getBoundingClientRect().width),
          add: right('.section-head [data-action]'), opt: right('[data-action="optimize-day"]'), acts: right('.item .acts, .row-item .acts'),
          stray: Array.from(document.querySelectorAll('main *')).filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && (b.right > w + 0.5 || b.left < -0.5); }).length };
      })()`);
      check(`MOB-REPORT-${w}-${tab}`, `данные из отчёта (адрес и заметка у места), ${w} px, ${tab}: всё в пределах экрана`, r.doc <= w + 1 && r.main <= w && r.stray === 0 && r.add <= w && r.acts <= w && r.name >= 120 && (tab !== 'itinerary' || r.opt <= w), 'кнопки и название места на экране, прокрутки нет', JSON.stringify(r));
    }
  }
  await viewport(1380, 900, false, 1);
  await boot({ version: 1, trips: [richTrip(), richTrip({ id: 't_r2', name: 'Грузия' })] });

  // ===== Печать ==========================================================
  await go('#/trip/t_r/itinerary');
  await sleep(500);
  await page.emulateMedia({ media: 'print' });
  await sleep(400);
  const pr = await page.evaluate(`({ topbar: getComputedStyle(document.querySelector('.topbar')).display, side: getComputedStyle(document.querySelector('.side')).display, acts: getComputedStyle(document.querySelector('.item .acts')).display, items: document.querySelectorAll('.item').length, visibleItems: Array.from(document.querySelectorAll('.item')).filter((e) => getComputedStyle(e).display !== 'none').length })`);
  check('PRINT-1', 'в версии для печати скрыты шапка, навигация и кнопки, места остаются', pr.topbar === 'none' && pr.side === 'none' && pr.acts === 'none' && pr.visibleItems === pr.items && pr.items > 0, 'только маршрут', JSON.stringify(pr));
  await shot('07-print-itinerary', { captureBeyondViewport: true });
  await page.emulateMedia({ media: null });
} catch (e) { crash('UI-99', 'ui suite', e); }

await finish('07-ui');
