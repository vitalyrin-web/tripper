import { test, expect, trip, open, saved, snapshot, submit, importFile } from './fixtures.mjs';

test('PK06 @P1 Проверка количества при редактировании и добавлении', async ({ page, stand }) => {
  const checklists = [{ id: 'list', name: 'В дорогу', items: [{ id: 'i', text: 'Футболка', qty: 4 }] }];
  await open(page, stand, { trips: [trip({ checklists })] }, 'packing');
  const current = page.locator('.cl-items .qty-input');
  const added = page.locator('.cl-add [name=qty]');
  await page.locator('.cl-add [name=text]').fill('Паспорт');
  for (const value of ['', '0', '-1', '2.5', '100']) {
    await current.fill(value);
    await current.press('Enter');
    await expect(current).toHaveValue('4');
    await added.fill(value);
    await page.locator('.cl-add button').click();
    await expect(page.locator('.cl-items li')).toHaveCount(1);
    expect(await added.evaluate(el => el.validity.valid)).toBe(false);
  }
  await current.fill('99');
  await current.press('Enter');
  await expect(page.locator('[data-action=qty-inc]')).toBeDisabled();
  await added.fill('99');
  await page.locator('.cl-add button').click();
  await saved(page);
  await page.reload();
  await expect(page.locator('.cl-head')).toContainText('0/198');
  await expect(page.locator('.cl-items li')).toHaveCount(2);
});

test('Отправка выбранного списка сборов в Markdown и Google Keep', async ({ page, stand }) => {
  await page.addInitScript(() => {
    navigator.share = async data => { window.sharedText = data.text; };
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const checklists = [
    { id: 'empty', name: 'Пустой', items: [] },
    { id: 'list', name: 'В дорогу', items: [
      { id: 'a', text: 'Паспорт' },
      { id: 'b', text: 'Футболка [белая]', qty: 2 }
    ] }
  ];
  await open(page, stand, { trips: [trip({ checklists })] }, 'packing');
  const preview = page.getByLabel('Текст списка');
  const share = page.getByRole('button', { name: 'Поделиться списком' });
  await share.first().click();
  await expect(preview).toHaveValue('# Пустой');
  await page.keyboard.press('Escape');
  await page.locator('[data-action=qty-inc]').last().click();
  await page.locator('.cl-items label').last().click();
  await saved(page);
  const before = await snapshot(page);
  await share.last().click();
  const markdown = '# В дорогу\n\n- [ ] Паспорт\n- [x] Футболка \\[белая\\] × 3';
  await expect(preview).toHaveValue(markdown);
  await page.getByRole('button', { name: 'Скопировать' }).click();
  await expect(page.getByText('Список скопирован')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\r\n/g, '\n')).toBe(markdown);
  await page.getByLabel('Формат', { exact: true }).selectOption('keep');
  const keep = 'В дорогу\n\n☐ Паспорт\n☑ Футболка [белая] × 3';
  await expect(preview).toHaveValue(keep);
  await expect(page.getByRole('link', { name: 'Открыть Google Keep' })).toHaveAttribute('href', 'https://keep.google.com/');
  await page.getByRole('button', { name: 'Поделиться', exact: true }).click();
  expect(await page.evaluate(() => window.sharedText)).toBe(keep);
  expect(await snapshot(page)).toEqual(before);
});

test('BU05 @P1 Суммы и доли семи категорий в бюджете', async ({ page, stand }) => {
  const categories = ['flight', 'stay', 'food', 'transport', 'activities', 'shopping', 'other'];
  const expenses = categories.map(category => ({ id: category, name: category, amount: 100, category }));
  await open(page, stand, { trips: [trip({ expenses })] }, 'budget');
  await page.getByText('Добавить расход').click();
  await page.locator('[name=name]').fill('Ужин');
  await page.locator('[name=category]').selectOption('food');
  await page.locator('[name=amount]').fill('300');
  await submit(page, 'expense');
  await saved(page);
  await expect(page.locator('.big')).toHaveText('1 000 ₽');
  const rows = page.locator('.cat-row');
  await expect(rows).toHaveCount(7);
  for (let i = 0; i < categories.length; i++) {
    const row = rows.nth(i);
    const food = categories[i] === 'food';
    await expect(row.locator('.cat-val')).toHaveText(food ? '400 ₽' : '100 ₽');
    await expect(row.locator('.bar span')).toHaveAttribute('style', food ? /width:40%/ : /width:10%/);
  }
  await expect(page.locator('.trip-hero')).toContainText('1 000 ₽');
  await page.locator('.brand').click();
  await expect(page.locator('.trip-card')).toContainText('1 000 ₽');
});

test('BK06 @P1 Пересортировка бронирований после изменения даты', async ({ page, stand }) => {
  const bookings = ['21T09:00', '20T17:00', '', '20T08:00'].map((start, index) => ({
    id: 'b' + index, title: 'Бронь ' + index, start: start ? '2027-03-' + start : ''
  }));
  await open(page, stand, { trips: [trip({ bookings })] }, 'bookings');
  const titles = page.locator('.booking .name');
  await expect(titles).toHaveText(['Бронь 2', 'Бронь 3', 'Бронь 1', 'Бронь 0']);
  await page.locator('[data-action=edit-booking][data-id=b0]').click();
  await page.locator('[name=start]').fill('2027-03-19T09:00');
  await submit(page, 'booking');
  await saved(page);
  await page.reload();
  await expect(titles).toHaveText(['Бронь 2', 'Бронь 0', 'Бронь 3', 'Бронь 1']);
});

for (const order of [[0, 5, 'X', 1, 4, 9, 6], ['X', 0, 5, 1, 4, 9, 6]]) {
  test('IT15 @P1 Фиксация встреч и мест без координат ' + order.join(','), async ({ page, stand }) => {
    const places = order.map((point, index) => ({
      id: 'p' + point, name: String(point), day: 0, order: index * 10,
      lat: point === 'X' ? null : 0, lng: point === 'X' ? null : point * 0.009,
      time: point === 4 ? '12:00' : ''
    }));
    await open(page, stand, { trips: [trip({ places })] }, 'itinerary');
    await page.getByText('Оптимизировать').click();
    await saved(page);
    await page.reload();
    const expected = order[0] === 'X' ? ['X', '0', '1', '5', '4', '6', '9'] : ['0', '1', 'X', '5', '4', '6', '9'];
    await expect(page.locator('.item .name button')).toHaveText(expected);
    const stored = (await snapshot(page)).trips[0].places;
    expect(stored.map(p => p.id).sort()).toEqual(places.map(p => p.id).sort());
    expect(stored.find(p => p.id === 'p4').time).toBe('12:00');
  });
}

const unsafeUrls = ['javascript:void(0)', 'data:text/plain,test', 'file:///test', 'ftp://example.org', '/relative', 'not a url'];

for (const kind of ['place', 'booking']) {
  test('SEC04 @P0 Недопустимые схемы ссылок — ' + kind, async ({ page, stand }) => {
    await open(page, stand, { trips: [trip()] }, kind === 'place' ? 'itinerary' : 'bookings');
    await page.locator('[data-action=add-' + kind + ']').first().click();
    const form = page.locator('form[data-form=' + kind + ']');
    await form.locator('[name=name], [name=title]').fill('Тест');
    for (const url of unsafeUrls) {
      await form.locator('[name=url]').fill(url);
      await form.locator('button[type=submit]').click();
      await expect(form).toBeVisible();
      expect((await snapshot(page)).trips[0][kind + 's']).toHaveLength(0);
    }
  });
}

test('SEC04 @P0 Небезопасные ссылки в импортированном файле', async ({ page, stand }) => {
  const places = unsafeUrls.map((url, i) => ({ id: 'p' + i, name: 'Место ' + i, url, day: 0 }));
  const bookings = unsafeUrls.map((url, i) => ({ id: 'b' + i, title: 'Бронь ' + i, url }));
  await open(page, stand, { trips: [] });
  await importFile(page, { trips: [trip({ places, bookings })] });
  await expect(page.locator('.trip-card')).toHaveCount(1);
  await saved(page);
  await page.reload();
  await page.locator('.trip-card').click();
  await expect(page.locator('.item')).toHaveCount(unsafeUrls.length);
  await expect(page.locator('.item a')).toHaveCount(0);
  await page.locator('.side').getByText('Бронирования').click();
  await expect(page.locator('.booking')).toHaveCount(unsafeUrls.length);
  await expect(page.locator('.booking a')).toHaveCount(0);
  const stored = (await snapshot(page)).trips[0];
  expect([...stored.places, ...stored.bookings].every(item => item.url === '')).toBe(true);
});
