// Бюджет: расходы (классы эквивалентности, граничные значения сумм и деления),
// прогресс-бар (граничные значения процентов), валюты, редактирование и удаление.
// Usage: node tests/qa/03-budget.mjs
import { open, boot, finish, check, info, crash, click, fill, submit, go, sleep, shot, text, texts, count, exists, saved, page, mkTrip, mkPlace } from './lib.mjs';

const nb = (s) => String(s).replace(/\u00a0|\u202f/g, ' ').replace(/\s+/g, ' ').trim();
const state = async () => JSON.parse(await saved());
const exps = async () => (await state()).trips[0].expenses;
const closeModalIfAny = () => page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
const B = '#/trip/t_b/budget';
const FORM = 'form[data-form="expense"]';

async function addExpense(values) {
  await closeModalIfAny();
  await click('[data-action="add-expense"]');
  await sleep(250);
  const f = await fill(FORM, values);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit(FORM);
}
async function editExpense(name, values) {
  await closeModalIfAny();
  const ok = await page.evaluate(`(() => { const r = Array.from(document.querySelectorAll('.row-item')).find((e) => e.querySelector('.name').textContent === ${JSON.stringify(name)}); if (!r) return 'MISSING'; r.querySelector('[data-action="edit-expense"]').click(); return 'ok'; })()`);
  if (ok !== 'ok') throw new Error('editExpense: ' + ok);
  await sleep(250);
  const f = await fill(FORM, values);
  if (f !== 'ok') throw new Error('fill: ' + f);
  return submit(FORM);
}
const row = (name) => page.evaluate(`(() => { const r = Array.from(document.querySelectorAll('.row-item')).find((e) => e.querySelector('.name').textContent === ${JSON.stringify(name)}); return r ? { amount: r.querySelector('.amount').textContent.trim(), sub: r.querySelector('.sub').textContent.trim() } : null; })()`);
const bar = async () => { const b = await page.evaluate(`(() => { const b = document.querySelector('.progress.lg > div'); return { style: b ? b.getAttribute('style') : null, text: document.querySelector('.budget-grid .card.pad').textContent }; })()`); return { style: b.style, text: nb(b.text) }; };

try {
  await open();
  await boot({ version: 1, trips: [mkTrip({ id: 't_b', budget: 1000 })] });
  await go(B);

  // ===== Сумма: классы эквивалентности и границы =========================
  let r = await addExpense({ name: 'Пустая сумма', amount: '' });
  check('EX-AMT-0', 'пустая сумма не отправляется', !r.submitted && r.invalid.some((x) => /amount/.test(x)), 'сообщение обязательного поля', JSON.stringify(r));
  await closeModalIfAny();
  r = await addExpense({ name: 'Ноль', amount: '0' });
  let toasts = await texts('.toast');
  check('EX-AMT-1', 'сумма 0 отклоняется с сообщением', (await exists(FORM)) && toasts.some((x) => /сумму больше нуля/i.test(x)) && (await exps()).length === 0, 'тост «Укажите сумму больше нуля», расход не создан', JSON.stringify(toasts));
  await sleep(3200);
  r = await addExpense({ name: 'Минус', amount: '-5' });
  check('EX-AMT-2', 'отрицательная сумма не отправляется', !r.submitted && r.invalid.some((x) => /amount/.test(x)), 'сообщение «должно быть не меньше 0»', JSON.stringify(r));
  await closeModalIfAny();
  r = await addExpense({ name: 'Копейка', amount: '0.01' });
  let rowTxt = await row('Копейка');
  check('EX-AMT-3', 'сумма 0,01 (нижняя граница шага) принимается', r.submitted && rowTxt && /0,01\s*₽/.test(rowTxt.amount), '«0,01 ₽»', JSON.stringify(rowTxt));
  r = await addExpense({ name: 'Тысяча копеек', amount: '0.001' });
  check('EX-AMT-4', 'сумма 0,001 (мельче шага 0,01) не отправляется', !r.submitted && r.invalid.some((x) => /amount/.test(x)), 'сообщение о шаге', JSON.stringify(r));
  await closeModalIfAny();
  r = await addExpense({ name: 'Двести копеек', amount: '0.02' });
  await addExpense({ name: 'Десятая', amount: '0.1' });
  const big = nb(await text('.big'));
  check('EX-AMT-5', 'суммы 0,01 + 0,02 + 0,1 складываются без ошибки округления (0,13 ₽)', r.submitted && /0,13\s*₽/.test(big), '«0,13 ₽»', big);
  r = await addExpense({ name: 'Гигант', amount: '1e300' });
  const bigRow = await row('Гигант');
  info('EX-AMT-6', 'сумма 1e300', `submitted=${r.submitted} показано="${bigRow && bigRow.amount}" всего="${nb(await text('.big'))}"`);
  await page.evaluate(`(() => { const b = document.querySelector('#modal-root [data-action="close-modal"]'); if (b) b.click(); })()`);
  r = await addExpense({ name: 'Бесконечность', amount: '1e309' });
  info('EX-AMT-7', 'сумма 1e309 (переполнение)', r.submitted ? 'принята' : 'отклонена: ' + r.invalid.join('; '));
  await closeModalIfAny();

  // ===== Название ========================================================
  r = await addExpense({ name: '   ', amount: '10' });
  toasts = await texts('.toast');
  check('EX-NAME-1', 'название из пробелов отклоняется с сообщением', (await exists(FORM)) && toasts.some((x) => /что оплачено/i.test(x)), 'тост «Укажите, что оплачено»', JSON.stringify(toasts));
  await sleep(3200);
  r = await addExpense({ name: '<script>x</script>', amount: '10' });
  const inj = await page.evaluate(`!!document.querySelector('.row-item .name script, .row-item .name b, .row-item .name img')`);
  check('EX-NAME-2', 'HTML в названии расхода выводится как текст', r.submitted && !inj && (await row('<script>x</script>')) !== null, 'название показано буквально', `injected=${inj}`);

  // ===== Деление на нескольких: классы эквивалентности и границы склонений =
  const splitCases = [
    { v: '', expect: 'не показывается' }, { v: '0', expect: 'не показывается' }, { v: '-3', expect: 'не показывается' },
    { v: '1', expect: 'не показывается' }, { v: '2', expect: 'на 2 человека' }, { v: '4', expect: 'на 4 человека' }, { v: '5', expect: 'на 5 человек' },
    { v: '21', expect: 'на 21 человека' }, { v: '22', expect: 'на 22 человека' }, { v: '25', expect: 'на 25 человек' },
    { v: '2.5', expect: 'дробное число человек не принимается' }
  ];
  for (const [i, c] of splitCases.entries()) {
    const nm = 'Деление ' + i;
    r = await addExpense({ name: nm, amount: '10', split: c.v });
    if (c.v === '2.5') {
      const rt = await row(nm);
      check('EX-SPLIT-' + i, 'дробное «разделить на 2,5 человека» не принимается', !r.submitted || (rt && !/человек/.test(rt.sub)), 'целое число ≥ 1', `submitted=${r.submitted} показано="${rt && rt.sub}"`);
    } else if (c.expect === 'не показывается') {
      const rt = await row(nm);
      check('EX-SPLIT-' + i, `разделить на «${c.v}»: деление не показывается`, !r.submitted || (rt && !/человек/.test(rt.sub)), 'поле отклонено или подписи о делении нет', r.submitted ? `показано «${rt && rt.sub}»` : 'отклонено браузером: ' + r.invalid.join('; '));
    } else {
      const rt = await row(nm);
      check('EX-SPLIT-' + i, `разделить на «${c.v}»: ${c.expect}`, r.submitted && rt && rt.sub.includes(c.expect), `«${c.expect}»`, rt ? rt.sub : 'нет строки');
    }
  }
  r = await addExpense({ name: 'Деление текст', amount: '10', split: 'abc' });
  const splitTxt = (await exps()).find((e) => e.name === 'Деление текст');
  check('EX-SPLIT-txt', 'текст в поле «Разделить на» не превращается в деление', r.submitted && splitTxt && splitTxt.split === 1, 'сохранено «на 1» (текст отброшён числовым полем)', `split=${splitTxt && splitTxt.split}`);

  // ===== Валюта, дата, плательщик =======================================
  const totalBefore = nb(await text('.big'));
  r = await addExpense({ name: 'Доллары', amount: '10', currency: 'USD', paidBy: 'Анна', date: '' });
  const cardUsd = nb(await text('.budget-grid .card.pad'));
  rowTxt = await row('Доллары');
  check('EX-CUR-1', 'расход в другой валюте показывается отдельно от общей суммы', r.submitted && rowTxt && /\$\s*$|10\s*\$/.test(rowTxt.amount) && /других валютах: 10\s*\$/.test(cardUsd) && nb(await text('.big')) === totalBefore, '«Также в других валютах: 10 $», итог не изменился', `${rowTxt && rowTxt.amount} | ${cardUsd}`);
  check('EX-DATE-1', 'расход без даты: подпись «без даты», плательщик указан', /без даты/.test(rowTxt.sub) && /оплатил\(а\): Анна/.test(rowTxt.sub), '«без даты · оплатил(а): Анна»', rowTxt.sub);
  r = await addExpense({ name: 'Вне поездки', amount: '10', date: '2030-01-01' });
  info('EX-DATE-2', 'расход с датой вне сроков поездки (2030 год)', r.submitted ? 'принят без замечаний' : 'отклонён');

  // ===== Порядок расходов ===============================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_b', expenses: [
    { id: 'e1', name: 'Март', category: 'food', amount: 1, currency: 'RUB', date: '2027-03-20', paidBy: '', split: 1, note: '' },
    { id: 'e2', name: 'Май', category: 'food', amount: 2, currency: 'RUB', date: '2027-05-20', paidBy: '', split: 1, note: '' },
    { id: 'e3', name: 'Без даты', category: 'food', amount: 3, currency: 'RUB', date: '', paidBy: '', split: 1, note: '' },
    { id: 'e4', name: 'Апрель', category: 'food', amount: 4, currency: 'RUB', date: '2027-04-20', paidBy: '', split: 1, note: '' }
  ] })] });
  await go(B);
  info('EX-SORT-1', 'порядок расходов в списке', (await texts('.row-item .name')).join(' → '));

  // ===== Редактирование и удаление ======================================
  r = await editExpense('Май', { amount: '250', name: 'Май (правка)' });
  rowTxt = await row('Май (правка)');
  check('EX-EDIT-1', 'редактирование расхода сохраняется', r.submitted && rowTxt && /250\s*₽/.test(rowTxt.amount) && !(await row('Май')), 'сумма 250 ₽, новое имя', JSON.stringify(rowTxt));
  const n0 = (await exps()).length;
  await page.evaluate(`Array.from(document.querySelectorAll('.row-item')).find((e) => e.querySelector('.name').textContent === 'Май (правка)').querySelector('[data-action="delete-expense"]').click()`);
  await sleep(250);
  await click('[data-action="close-modal"]');
  await sleep(1000);
  check('EX-DEL-1', 'удаление расхода → «Отмена»: расход остаётся', (await exps()).length === n0, `${n0} расходов`, `${(await exps()).length}`);
  await page.evaluate(`Array.from(document.querySelectorAll('.row-item')).find((e) => e.querySelector('.name').textContent === 'Май (правка)').querySelector('[data-action="delete-expense"]').click()`);
  await sleep(250);
  await click('[data-action="confirm-yes"]');
  await sleep(1000);
  check('EX-DEL-2', 'удаление расхода → «Удалить»: расход удалён', (await exps()).length === n0 - 1, `${n0 - 1} расходов`, `${(await exps()).length}`);

  // ===== Прогресс-бар: граничные значения процентов ======================
  await boot({ version: 1, trips: [mkTrip({ id: 't_b', budget: 1000, expenses: [{ id: 'anchor', name: 'Якорь', category: 'other', amount: 1, currency: 'RUB', date: '2027-03-20', paidBy: '', split: 1, note: '' }] })] });
  await go(B);
  await shot('03-budget-empty');
  for (const total of [800, 804, 806, 999, 1000, 1001, 1500]) {
    await editExpense('Якорь', { amount: String(total) });
    const b = await bar();
    const color = /--danger/.test(b.style || '') ? 'red' : /--warning/.test(b.style || '') ? 'orange' : /--success/.test(b.style || '') ? 'green' : b.style;
    const pctShown = (b.text.match(/(\d+)% от бюджета/) || [])[1];
    // Ожидание: ≤ 80 % — зелёный, 81–100 % — оранжевый, свыше 100 % — красный и честный процент.
    const expectedColor = total <= 804 ? 'green' : total <= 1000 ? 'orange' : 'red';
    const expectedPct = String(Math.round(total / 10));
    const balance = (total > 1000 ? 'перерасход ' : 'остаток ') + Math.abs(total - 1000) + ' ₽';
    check(`BAR-${total}`, `потрачено ${total} из 1000, цвет ${expectedColor}, подпись ${expectedPct} %`, color === expectedColor && pctShown === expectedPct && b.text.includes(balance) && (total <= 1000 || b.style.includes('width:100%')), `${expectedPct} % от бюджета, ${balance}`, `${color}, показано ${pctShown} % · «${b.text}»`);
    if (total === 1500) await shot('03-budget-over');
  }

  // ===== Смена валюты поездки ===========================================
  await boot({ version: 1, trips: [mkTrip({ id: 't_b', currency: 'RUB', budget: 1000, places: [mkPlace(1, { name: 'Билет в музей', day: 0, cost: 1000 })], expenses: [{ id: 'e1', name: 'Ужин', category: 'food', amount: 500, currency: 'RUB', date: '2027-03-20', paidBy: '', split: 1, note: '' }] })] });
  await go(B);
  const beforeCur = { budget: nb(await text('.budget-grid .card.pad')) };
  await click('[data-action="edit-trip"]');
  await sleep(250);
  await fill('form[data-form="trip"]', { currency: 'USD' });
  r = await submit('form[data-form="trip"]');
  await sleep(600);
  const budgetCard = nb(await text('.budget-grid .card.pad'));
  const placeCost = await page.evaluate(`document.querySelector('.item .cost')?.textContent || null`);
  await go('#/trip/t_b/itinerary');
  const placeCostIt = await page.evaluate(`document.querySelector('.item .cost')?.textContent.trim() || null`);
  check('CUR-1', 'стоимость места в маршруте и бюджете сохраняет валюту', /1 000 ₽/.test(nb(placeCostIt)) && budgetCard.includes('Входные билеты из маршрута: 1 000 ₽'), '1 000 ₽ в обоих разделах', `карточка места «${placeCostIt}», бюджет «${budgetCard}»`);
  info('CUR-2', 'бюджет после смены валюты на USD (расход 500 RUB, бюджет 1000)', budgetCard);
  await shot('03-currency-change');
} catch (e) { crash('BUD-99', 'budget suite', e); }

await finish('03-budget');
