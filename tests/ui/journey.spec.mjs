import { readFile } from 'node:fs/promises';
import { test, expect, trip, open, saved, snapshot, submit, importFile } from './fixtures.mjs';

for (const mode of ['local', 'GAS']) {
  test('E2E01 @P0 Поездка с нуля и восстановление — ' + mode, async ({ page, stand, gas }) => {
    const remote = mode === 'GAS';
    if (remote) {
      await page.route('**/_api/load', route => route.fulfill({ json: { state: { trips: [] } } }), { times: 1 });
      await page.goto(gas.url);
    } else {
      await open(page, stand, { trips: [] });
    }
    const app = remote ? page.frameLocator('iframe') : page;
    const field = name => app.locator('[name="' + name + '"]');
    const tab = name => app.locator('.side').getByText(name, { exact: true });
    await app.getByText('Новое путешествие').click();
    await field('name').fill('Север');
    await field('destination').fill('Токио');
    await field('start').fill('2027-03-20');
    await field('end').fill('2027-03-22');
    await field('budget').fill('1000');
    await submit(app, 'trip');
    await expect(app.locator('.day')).toHaveCount(4);
    await app.locator('[data-action=add-place][data-day="1"]').click();
    await app.locator('#place-search').fill('Сибуя');
    await app.locator('#place-search').press('Enter');
    await app.locator('#place-search-results button').click();
    await field('cost').fill('100');
    await submit(app, 'place');
    await expect(app.locator('[data-drop-day="1"] .item')).toContainText('Сибуя');

    await tab('Бюджет').click();
    await app.getByText('Добавить расход').click();
    await field('name').fill('Ужин');
    await field('amount').fill('300');
    await field('split').fill('2');
    await submit(app, 'expense');

    await tab('Сборы').click();
    await app.getByText('Новый список').click();
    await field('name').fill('В дорогу');
    await submit(app, 'checklist');
    for (const [name, qty] of [['Паспорт', '1'], ['Футболка', '4']]) {
      await field('text').fill(name);
      await field('qty').fill(qty);
      await submitItem(app);
    }
    await app.locator('.cl-items label').first().click();
    await expect(app.locator('.cl-head')).toContainText('1/5');

    await tab('Бронирования').click();
    await app.getByText('Добавить бронь').click();
    await field('title').fill('Отель');
    await field('type').selectOption('hotel');
    await app.locator('#booking-search').fill('Сибуя');
    await app.locator('#booking-search').press('Enter');
    await app.locator('#booking-search-results button').click();
    await submit(app, 'booking');

    await tab('Заметки').click();
    await app.getByText('Новая заметка').click();
    await app.locator('.note-text').fill('Встретиться у входа');
    await saved(app);
    await page.reload();
    await app.locator('.brand').click();
    await expect(app.locator('.trip-card')).toHaveCount(1);
    await expect(app.locator('.trip-card')).toContainText('3 дня');
    await expect(app.locator('.trip-card')).toContainText('1 место');
    await expect(app.locator('.trip-card')).toContainText('300 ₽');
    await expect(app.locator('.trip-card')).toContainText('20%');
    await app.locator('.trip-card').click();
    await tab('Бюджет').click();
    await expect(app.locator('.budget-grid')).toContainText('остаток 700 ₽');
    await expect(app.locator('.budget-grid')).toContainText('Входные билеты из маршрута: 100 ₽');
    await tab('Карта').click();
    await expect(app.locator('.pin')).toHaveCount(2);
    await expect(app.locator('.pin.sq')).toHaveText('★');
    await expect(app.locator('.pin:not(.sq)')).toHaveText('1');
    await tab('Бронирования').click();
    await expect(app.locator('.booking')).toContainText('Отель');
    await tab('Заметки').click();
    await expect(app.locator('.note-text')).toHaveValue('Встретиться у входа');
  });
}

async function submitItem(app) {
  await app.locator('.cl-add button[type=submit]').click();
  await expect(app.locator('.cl-add [name=text]')).toHaveValue('');
}

test('E2E02 @P0 Восстановление двух поездок после удаления и печать копии', async ({ page, stand }) => {
  const source = trip({ places: [{ id: 'm', name: 'Парк', day: 0 }], notes: [{ id: 'n', text: 'План' }] });
  await open(page, stand, { trips: [source] }, 'itinerary');
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByText('Дублировать поездку').click();
  await expect(page.locator('.trip-hero h1')).toHaveText('Север (копия)');
  await page.locator('.brand').click();
  await page.locator('.trip-card[data-id=t1]').click();
  await page.getByText('Парк', { exact: true }).click();
  await page.locator('[name=name]').fill('Музей');
  await submit(page, 'place');
  await saved(page);
  const before = await snapshot(page);
  await page.getByRole('button', { name: 'Меню' }).click();
  const download = page.waitForEvent('download');
  await page.getByText('Экспорт JSON').click();
  const file = await readFile(await (await download).path(), 'utf8');
  expect(JSON.parse(file)).toEqual(before);
  for (let i = 0; i < 2; i++) {
    if (i) await page.locator('.trip-card').click();
    await page.getByRole('button', { name: 'Удалить поездку' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
    await saved(page);
  }
  await page.reload();
  await expect(page.getByText(/Пока пусто/)).toBeVisible();
  await importFile(page, file);
  await expect(page.locator('.trip-card')).toHaveCount(2);
  await saved(page);
  expect(await snapshot(page)).toEqual(before);
  await page.getByText('Север (копия)', { exact: true }).click();
  await page.locator('.side').getByText('Заметки').click();
  await page.locator('.note-text').fill('Изменённая копия');
  await saved(page);
  const [original, copy] = (await snapshot(page)).trips;
  expect(original).toEqual(before.trips[0]);
  expect(copy.notes[0].text).toBe('Изменённая копия');
  await page.evaluate(() => { window.print = () => { window.printed = true; }; });
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByText('Печать маршрута').click();
  await page.waitForFunction(() => window.printed === true);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.side')).toBeHidden();
  await expect(page.locator('.item .name')).toHaveText('Парк');
  const pdf = await page.pdf({ format: 'A4' });
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
});

test('TR14 @P0 Глубокое копирование поездки и независимое редактирование', async ({ page, stand }) => {
  const original = trip({
    places: [{ id: 'p', name: 'Парк', day: 0 }],
    expenses: [{ id: 'e', name: 'Обед', amount: 200 }],
    checklists: [{ id: 'c', name: 'Сборы', items: [{ id: 'i', text: 'Паспорт', qty: 1 }] }],
    bookings: [{ id: 'b', title: 'Отель' }],
    notes: [{ id: 'n', text: 'Оригинал' }]
  });
  await open(page, stand, { trips: [original] }, 'itinerary');
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByText('Дублировать поездку').click();
  await expect(page.locator('.trip-hero h1')).toHaveText('Север (копия)');
  await saved(page);
  const [source, copy] = (await snapshot(page)).trips;
  expect(copy.id).not.toBe(source.id);
  for (const key of ['places', 'expenses', 'checklists', 'bookings', 'notes']) {
    expect(copy[key][0].id).not.toBe(source[key][0].id);
  }
  expect(copy.checklists[0].items[0].id).not.toBe(source.checklists[0].items[0].id);
  await page.getByText('Парк', { exact: true }).click();
  await page.locator('[name=name]').fill('Музей');
  await submit(page, 'place');
  await page.locator('.side').getByText('Сборы').click();
  await page.locator('[data-action=qty-inc]').click();
  await page.locator('.side').getByText('Заметки').click();
  await page.locator('.note-text').fill('Копия');
  await saved(page);
  await page.reload();
  const [unchanged, edited] = (await snapshot(page)).trips;
  expect(unchanged).toEqual(source);
  expect(edited.places[0].name).toBe('Музей');
  expect(edited.checklists[0].items[0].qty).toBe(2);
  expect(edited.notes[0].text).toBe('Копия');
});
