// Сборы: списки и пункты (классы эквивалентности), прогресс (границы 0 % / 100 %),
// готовые шаблоны (объединение с существующим списком, повторное применение), удаление,
// переименование списков, счётчик количества у пункта.
// Usage: node tests/qa/04-packing.mjs
import { open, boot, finish, check, info, crash, click, fill, submit, go, sleep, shot, text, texts, count, exists, saved, reload, viewport, page, mkTrip } from './lib.mjs';

const state = async () => JSON.parse(await saved());
const lists = async () => (await state()).trips[0].checklists;
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
const P = '#/trip/t_p/packing';
const card = (id) => `.checklist[data-cl="${id}"]`;
const cardInfo = (id) => page.evaluate(`(() => { const c = document.querySelector(${JSON.stringify(card(id))}); if (!c) return null; return { title: c.querySelector('h3').textContent, counter: c.querySelector('.cl-head .muted').textContent, width: c.querySelector('.progress > div').style.width, items: Array.from(c.querySelectorAll('.cl-text')).map((e) => e.textContent), overflow: c.scrollWidth > c.clientWidth }; })()`);
const heroStat = async () => (await texts('.trip-hero .stats .stat')).join(' | ');

async function newChecklist(name) {
  await closeModalIfAny();
  await click('[data-action="add-checklist"]');
  await sleep(250);
  const f = await fill('form[data-form="checklist"]', { name });
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit('form[data-form="checklist"]');
}
async function addItem(cl, text) {
  await fill(`form[data-form="add-item"][data-cl="${cl}"]`, { text });
  return submit(`form[data-form="add-item"][data-cl="${cl}"]`);
}

try {
  await open();
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'c1', name: 'Документы', items: [{ id: 'i1', text: 'Паспорт', done: true }, { id: 'i2', text: 'Виза', done: false }, { id: 'i3', text: 'Страховка', done: false }] }] })] });
  await go(P);

  // ===== Новый список ====================================================
  let r = await newChecklist('   ');
  let toasts = await texts('.toast');
  check('CL-NAME-1', 'название списка из пробелов отклоняется с сообщением', toasts.some((x) => /название/i.test(x)) || !(await exists('form[data-form="checklist"]')), 'сообщение «Укажите название списка»', `submitted=${r.submitted} toasts=${JSON.stringify(toasts)} окно=${await exists('form[data-form="checklist"]')}`);
  await sleep(3200);
  r = await newChecklist('Аптечка');
  let info0 = await cardInfo('c1');
  let cards = await count('.checklist');
  check('CL-ADD-1', 'новый список создаётся пустым (0/0)', r.submitted && cards === 2, '2 списка', `submitted=${r.submitted} списков=${cards}`);
  const ap = (await lists()).find((c) => c.name === 'Аптечка');
  info('CL-ADD-2', 'пустой список: счётчик и прогресс', JSON.stringify(await cardInfo(ap.id)));

  // ===== Пункты: классы эквивалентности ==================================
  const apId = ap.id;
  r = await addItem(apId, '   ');
  const emptyVal = await page.evaluate(`document.querySelector('form[data-form="add-item"][data-cl="${apId}"] input').value`);
  check('CL-ITEM-1', 'пункт из пробелов не добавляется, поле очищается / есть сообщение', (await lists()).find((c) => c.id === apId).items.length === 0 && (emptyVal === '' || (await texts('.toast')).length > 0), 'пункт не создан, поле очищено или подсказка', `значение поля="${emptyVal}"`);
  r = await addItem(apId, '  Пластырь  ');
  let li = (await lists()).find((c) => c.id === apId).items;
  const inpVal = await page.evaluate(`document.querySelector('form[data-form="add-item"][data-cl="${apId}"] input').value`);
  check('CL-ITEM-2', 'пункт добавляется с обрезкой пробелов, поле очищается', r.submitted && li.length === 1 && li[0].text === 'Пластырь' && li[0].done === false && inpVal === '', '«Пластырь», поле пустое', JSON.stringify(li));
  r = await addItem(apId, 'Пластырь');
  li = (await lists()).find((c) => c.id === apId).items;
  info('CL-ITEM-3', 'повтор пункта «Пластырь»', li.length === 2 ? 'добавлен второй раз (дубликат разрешён)' : 'отклонён');
  r = await addItem(apId, '<b>Жгут</b> & бинт');
  const selInj = `${card(apId)} .cl-text b, ${card(apId)} .cl-text img, ${card(apId)} .cl-text img, ${card(apId)} .cl-items li > :not(label):not(button):not(.qty)`;
  const inj = await page.evaluate(`!!document.querySelector(${JSON.stringify(selInj)})`);
  check('CL-ITEM-4', 'HTML в тексте пункта выводится как текст', r.submitted && !inj, 'символы показаны буквально', `injected=${inj}`);
  const longItem = 'О'.repeat(300) + ' конец';
  r = await addItem(apId, longItem);
  await sleep(300);
  const ov = await page.evaluate(`({ doc: document.documentElement.scrollWidth > window.innerWidth, card: document.querySelector(${JSON.stringify(card(apId))}).scrollWidth > document.querySelector(${JSON.stringify(card(apId))}).clientWidth + 1 })`);
  check('CL-ITEM-5', 'пункт в 300+ символов не ломает раскладку', r.submitted && !ov.doc && !ov.card, 'текст переносится, горизонтальной прокрутки нет', JSON.stringify(ov));
  await shot('04-packing-long-item');

  // ===== Прогресс: границы 0 % и 100 % ===================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'c0', name: 'Ничего не собрано', items: [{ id: 'a', text: 'A', done: false }, { id: 'b', text: 'B', done: false }] }] })] });
  await go(P);
  let ci = await cardInfo('c0');
  let hs = await heroStat();
  check('CL-PROG-0', '0 из 2 собрано: «0/2», полоса 0 %, в шапке «Собрано 0 %»', ci.counter === '0/2' && ci.width === '0%' && /Собрано 0 ?%/.test(hs), '0/2, 0 %', `${ci.counter} ${ci.width} | ${hs}`);
  await click(`${card('c0')} input[type=checkbox][data-id="a"]`);
  await sleep(400);
  ci = await cardInfo('c0');
  hs = await heroStat();
  check('CL-PROG-50', '1 из 2: счётчик, полоса и шапка обновляются', ci.counter === '1/2' && ci.width === '50%' && /Собрано 50 ?%/.test(hs), '1/2, 50 %', `${ci.counter} ${ci.width} | ${hs}`);
  await click(`${card('c0')} input[type=checkbox][data-id="b"]`);
  await sleep(1400);
  ci = await cardInfo('c0');
  hs = await heroStat();
  const persisted = (await state()).trips[0].checklists[0].items.every((i) => i.done);
  check('CL-PROG-100', '2 из 2: «2/2», полоса 100 %, сохраняется после перезагрузки', ci.counter === '2/2' && ci.width === '100%' && /Собрано 100 ?%/.test(hs) && persisted, '2/2, 100 %', `${ci.counter} ${ci.width} | ${hs} persisted=${persisted}`);
  await reload();
  await go(P);
  ci = await cardInfo('c0');
  check('CL-PROG-RELOAD', 'после перезагрузки отметки на месте', ci && ci.counter === '2/2' && (await count(`${card('c0')} input:checked`)) === 2, '2/2, оба флажка стоят', JSON.stringify(ci));
  await shot('04-packing-100');

  // ===== Готовые списки ==================================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'mine', name: 'Техника', items: [{ id: 'm1', text: 'Зарядка и кабели', done: false }, { id: 'm2', text: 'Моё полотенце', done: true }] }] })] });
  await go(P);
  await click('[data-action="packing-templates"]');
  await sleep(300);
  const tplNames = await texts('.tmpl .name');
  info('TMPL-00', 'шаблоны в окне', tplNames.join(' | '));
  await click('[data-action="apply-template"][data-key="tech"]');
  await sleep(1200);
  let mine = (await lists()).find((c) => c.name === 'Техника');
  check('TMPL-1', 'шаблон дополняет одноимённый список: без дублей, свои пункты целы', mine.items.length === 2 + 6 - 1 && mine.items.some((i) => i.text === 'Моё полотенце' && i.done) && mine.items.filter((i) => i.text === 'Зарядка и кабели').length === 1, '2 своих + 5 новых = 7 пунктов', `пунктов=${mine.items.length}`);
  const t1 = (await texts('.toast')).join(' | ');
  check('TMPL-1a', 'сообщение о добавленных пунктах', /Добавлено пунктов: 5/.test(t1), '«Добавлено пунктов: 5»', t1);
  await click('[data-action="packing-templates"]');
  await sleep(300);
  await click('[data-action="apply-template"][data-key="tech"]');
  await sleep(1200);
  mine = (await lists()).find((c) => c.name === 'Техника');
  const t2 = (await texts('.toast')).join(' | ');
  check('TMPL-2', 'повторное применение шаблона не дублирует пункты', mine.items.length === 7 && /Все пункты уже есть/.test(t2), '7 пунктов, «Все пункты уже есть в списке»', `пунктов=${mine.items.length} | ${t2}`);
  await click('[data-action="packing-templates"]');
  await sleep(300);
  await click('[data-action="apply-template"][data-key="beach"]');
  await sleep(1200);
  const beach = (await lists()).find((c) => c.name === 'Пляж');
  check('TMPL-3', 'шаблон без одноимённого списка создаёт новый', !!beach && beach.items.length === 6 && beach.items.every((i) => !i.done), 'список «Пляж» из 6 пунктов', beach ? `пунктов=${beach.items.length}` : 'нет списка');
  // Регистронезависимое слияние
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'd', name: 'Документы', items: [{ id: 'd1', text: 'паспорт', done: false }] }] })] });
  await go(P);
  await click('[data-action="packing-templates"]');
  await sleep(300);
  await click('[data-action="apply-template"][data-key="docs"]');
  await sleep(1200);
  const docs = (await lists()).find((c) => c.name === 'Документы');
  info('TMPL-4', 'свой пункт «паспорт» + шаблон «Документы»', `${docs.items.length} пунктов; «Паспорт» ${docs.items.some((i) => i.text === 'Паспорт') ? 'добавлен' : 'не добавлен (совпал без учёта регистра)'}`);

  // ===== Переименование списка ===========================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'cr', name: 'Документы', items: [{ id: 'r1', text: 'Паспорт', done: true }] }] })] });
  await go(P);
  const renameForm = '#modal-root form[data-form="checklist"]';
  await click(`${card('cr')} [data-action="rename-checklist"]`);
  await sleep(300);
  const prefill = await page.evaluate(`({ value: document.querySelector(${JSON.stringify(renameForm + ' input[name=name]')}).value, title: document.querySelector('#modal-root h2').textContent })`);
  check('CL-RENAME-0', 'карандаш открывает окно переименования с текущим названием', prefill.value === 'Документы' && /Переименование/.test(prefill.title), 'окно «Переименование списка», название подставлено', JSON.stringify(prefill));
  await fill(renameForm, { name: '   ' });
  r = await submit(renameForm);
  toasts = await texts('.toast');
  let cr = (await lists()).find((c) => c.id === 'cr');
  check('CL-RENAME-1', 'пустое название отклоняется, список не меняется', toasts.some((x) => /название/i.test(x)) && cr.name === 'Документы' && (await exists(renameForm)), 'сообщение «Укажите название списка», окно открыто', `toasts=${JSON.stringify(toasts)} name="${cr.name}"`);
  await fill(renameForm, { name: '  Документы и деньги  ' });
  r = await submit(renameForm);
  await sleep(1400);
  cr = (await lists()).find((c) => c.id === 'cr');
  const headNow = (await cardInfo('cr')).title;
  check('CL-RENAME-2', 'новое название сохраняется — в шапке и в хранилище, пункты целы', r.submitted && headNow === 'Документы и деньги' && cr.name === 'Документы и деньги' && cr.items.length === 1 && cr.items[0].done && !(await exists('#modal-root .modal')), 'заголовок и сохранённое имя — «Документы и деньги»', `h3="${headNow}" stored="${cr.name}" items=${JSON.stringify(cr.items)}`);
  // Открыл и закрыл, ничего не меняя, — вопрос «Отменить ввод?» не появляется.
  await click(`${card('cr')} [data-action="rename-checklist"]`);
  await sleep(300);
  await click('#modal-root [data-action="close-modal"]');
  await sleep(200);
  check('CL-RENAME-3', 'закрытие окна без правок не переспрашивает', !(await exists('#modal-root .modal')) && !(await exists('#confirm-root .modal')), 'окно закрылось сразу', `modal=${await exists('#modal-root .modal')} confirm=${await exists('#confirm-root .modal')}`);
  await shot('04-packing-renamed');

  // ===== Количество у пункта =============================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'cq', name: 'Одежда', items: [{ id: 'q1', text: 'Футболка', done: false }, { id: 'q2', text: 'Паспорт', done: true }] }] })] });
  await go(P);
  const step = (id, act) => `${card('cq')} [data-action="${act}"][data-id="${id}"]`;
  const qtyUi = () => page.evaluate(`(() => { const li = document.querySelector(${JSON.stringify(card('cq') + ' li[data-id="q1"]')}); const v = li.querySelector('.qty-val'); return { shown: v.textContent, many: v.classList.contains('many'), decDisabled: li.querySelector('[data-action="qty-dec"]').disabled }; })()`);
  let q = await qtyUi();
  check('CL-QTY-1', 'у пункта без количества стоит 1, «−» при этом неактивен (пункт нельзя стереть счётчиком)', q.shown === '1' && !q.many && q.decDisabled, '«− 1 +», «−» неактивен', JSON.stringify(q));
  for (let i = 0; i < 3; i++) { await click(step('q1', 'qty-inc')); await sleep(120); }
  await sleep(1300);
  q = await qtyUi();
  let cq = (await lists()).find((c) => c.id === 'cq');
  check('CL-QTY-2', '«+» увеличивает количество (1 → 4), число выделяется и сохраняется', q.shown === '4' && q.many && cq.items[0].qty === 4, '«− 4 +», в хранилище qty: 4', `${JSON.stringify(q)} stored=${JSON.stringify(cq.items.map((i) => i.qty))}`);
  await click(step('q1', 'qty-dec'));
  await sleep(150);
  q = await qtyUi();
  check('CL-QTY-3', '«−» уменьшает количество (4 → 3)', q.shown === '3' && q.many && !q.decDisabled, '«− 3 +»', JSON.stringify(q));
  ci = await cardInfo('cq'); hs = await heroStat();
  check('CL-QTY-4', 'прогресс считается по вещам: собран 1 паспорт из 4 вещей → «1/4», 25 %', ci.counter === '1/4' && ci.width === '25%' && /Собрано 25 ?%/.test(hs), '1/4 и «Собрано 25 %»', `${ci.counter} ${ci.width} | ${hs}`);
  await click(`${card('cq')} input[type=checkbox][data-id="q1"]`);
  await sleep(500);
  ci = await cardInfo('cq'); hs = await heroStat();
  check('CL-QTY-5', 'галочка отмечает пункт целиком: все 3 футболки собраны → «4/4», 100 %', ci.counter === '4/4' && ci.width === '100%' && /Собрано 100 ?%/.test(hs), '4/4 и «Собрано 100 %»', `${ci.counter} ${ci.width} | ${hs}`);
  for (let i = 0; i < 4; i++) { await click(step('q1', 'qty-dec')); await sleep(120); }
  await sleep(1300);
  q = await qtyUi();
  cq = (await lists()).find((c) => c.id === 'cq');
  check('CL-QTY-6', '«−» не опускается ниже 1 и не удаляет пункт', q.shown === '1' && q.decDisabled && cq.items.length === 2 && cq.items[0].qty === 1, 'осталось «− 1 +», пункт на месте', `${JSON.stringify(q)} stored=${JSON.stringify(cq.items.map((i) => i.qty))}`);
  // Набранное в поле «Добавить пункт» не должно пропадать, когда рядом щёлкают счётчиком.
  await page.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(card('cq') + ' input[name=text]')}); i.value = 'Носки'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await click(step('q1', 'qty-inc'));
  await sleep(150);
  const draft = await page.evaluate(`document.querySelector(${JSON.stringify(card('cq') + ' input[name=text]')}).value`);
  check('CL-QTY-7', 'текст, набранный в поле «Добавить пункт», не пропадает при нажатии на счётчик', draft === 'Носки', 'в поле осталось «Носки»', `поле="${draft}"`);
  await shot('04-packing-qty');
  // Клавиатура: после перерисовки карточки фокус остаётся на той же кнопке счётчика.
  const focus = await page.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(step('q1', 'qty-inc'))}); b.focus(); b.click(); return { action: document.activeElement.dataset.action, id: document.activeElement.dataset.id }; })()`);
  check('CL-QTY-8', 'после нажатия фокус остаётся на кнопке счётчика — можно щёлкать клавиатурой', focus.action === 'qty-inc' && focus.id === 'q1', 'фокус на «+» того же пункта', JSON.stringify(focus));
  // Чужой файл: количество может быть каким угодно — округляется и держится в пределах 1…99.
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'cn', name: 'Проверка', items: [
    { id: 'n1', text: 'A', qty: 'abc' }, { id: 'n2', text: 'B', qty: 0 }, { id: 'n3', text: 'C', qty: 2.5 }, { id: 'n4', text: 'D', qty: -3 }, { id: 'n5', text: 'E', qty: 1000 }, { id: 'n6', text: 'F', qty: 7 }, { id: 'n7', text: 'G' }
  ] }] })] });
  await go(P);
  const shownQtys = await texts(`${card('cn')} .qty-val`);
  const plusLocked = await page.evaluate(`document.querySelector(${JSON.stringify(card('cn') + ' [data-action="qty-inc"][data-id="n5"]')}).disabled`);
  await click(`${card('cn')} [data-action="qty-inc"][data-id="n1"]`);
  await sleep(1300);
  const storedQtys = (await lists()).find((c) => c.id === 'cn').items.map((i) => i.qty);
  check('CL-QTY-9', 'количество из чужого файла приводится к целому 1…99: «abc», 0 и −3 → 1; 2,5 → 3; 1000 → 99', shownQtys.join() === '1,1,3,1,99,7,1' && plusLocked && storedQtys.join() === '2,1,3,1,99,7,1', 'на экране 1, 1, 3, 1, 99, 7, 1; на 99 «+» неактивен; сохраняется в том же виде', `на экране=${shownQtys.join()} в хранилище=${storedQtys.join()} плюсНа99=${plusLocked}`);
  // Телефон: строка со счётчиком и длинным названием помещается по ширине.
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'cm', name: 'Очень длинное название списка для проверки узкого экрана', items: [{ id: 'm1', text: 'Солнцезащитный крем и средство от комаров в дорогу', qty: 4, done: false }, { id: 'm2', text: 'Паспорт', done: true }] }] })] });
  for (const w of [375, 320]) {
    await viewport(w, 740, true, 2); await reload(); await go(P);
    const mob = await page.evaluate(`({ wide: document.documentElement.scrollWidth > ${w}, card: (() => { const c = document.querySelector(${JSON.stringify(card('cm'))}); return c.scrollWidth > c.clientWidth + 1; })(), stepperInside: (() => { const b = document.querySelector(${JSON.stringify(card('cm') + ' [data-action="qty-inc"][data-id="m1"]')}).getBoundingClientRect(); return b.left >= 0 && b.right <= ${w}; })() })`);
    check('CL-QTY-MOB-' + w, `экран ${w} px: пункт со счётчиком и длинным названием не выступает за экран`, !mob.wide && !mob.card && mob.stepperInside, 'горизонтальной прокрутки нет, счётчик на экране', JSON.stringify(mob));
    if (w === 375) await shot('04-packing-qty-375');
  }
  await viewport(1380, 900); await reload();

  // ===== Удаление ========================================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_p', checklists: [{ id: 'c1', name: 'Список 1', items: [{ id: 'i1', text: 'A', done: false }, { id: 'i2', text: 'B', done: false }] }, { id: 'c2', name: 'Список 2', items: [] }] })] });
  await go(P);
  await click(`${card('c1')} [data-action="delete-item"][data-id="i1"]`);
  await sleep(1000);
  let c1 = (await lists()).find((c) => c.id === 'c1');
  check('CL-DEL-ITEM', 'удаление пункта', c1.items.length === 1 && c1.items[0].text === 'B', 'остался только «B»', JSON.stringify(c1.items));
  await click(`${card('c1')} [data-action="delete-checklist"]`);
  await sleep(250);
  await click('[data-action="close-modal"]');
  await sleep(1000);
  check('CL-DEL-1', 'удаление списка → «Отмена»: список остаётся', (await lists()).length === 2, '2 списка', `${(await lists()).length}`);
  await click(`${card('c1')} [data-action="delete-checklist"]`);
  await sleep(250);
  await click('[data-action="confirm-yes"]');
  await sleep(1000);
  check('CL-DEL-2', 'удаление списка → «Удалить»: список удалён', (await lists()).length === 1 && !(await lists()).some((c) => c.id === 'c1'), '1 список', `${(await lists()).length}`);
} catch (e) { crash('PACK-99', 'packing suite', e); }

await finish('04-packing');
