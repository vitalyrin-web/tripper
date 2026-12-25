import { readFile } from 'node:fs/promises';
import { test, expect, trip, open, saved, snapshot, importFile } from './fixtures.mjs';

const original = { version: 1, trips: [trip(), trip({ id: 't2', name: 'Вторая' })] };
const replacement = { version: 1, trips: [trip({ id: 'new', name: 'Юг' })] };

test('IO02 @P0 Отмена импорта сохраняет обе поездки', async ({ page, stand }) => {
  await open(page, stand, original);
  const downloads = [];
  page.on('download', file => downloads.push(file));
  for (let i = 0; i < 2; i++) {
    await importFile(page, replacement);
    await expect(page.getByRole('dialog')).toContainText('Все текущие поездки (2) будут заменены');
    await expect(page.getByRole('dialog')).toContainText('Поездок в файле — 1');
    expect(await snapshot(page)).toEqual(original);
    await page.getByText('Отмена').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await snapshot(page)).toEqual(original);
  }
  expect(downloads).toEqual([]);
});

test('IO03 @P0 Замена и восстановление из скачанной копии', async ({ page, stand }) => {
  await open(page, stand, original, 'budget');
  await importFile(page, replacement);
  const download = page.waitForEvent('download');
  await page.getByText('Заменить', { exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^tripper-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = await readFile(await file.path(), 'utf8');
  expect(JSON.parse(backup)).toEqual(original);
  await saved(page);
  await page.reload();
  await expect(page.locator('.trip-card')).toHaveText(/Юг/);
  await importFile(page, backup);
  await page.getByText('Заменить', { exact: true }).click();
  await saved(page);
  expect(await snapshot(page)).toEqual(original);
});

for (const raw of ['', '{', 'null', '[]', '{}', '{"trips":null}', '{"trips":[null]}', '{"trips":[[]]}',
  '{"trips":[{"places":{}}]}', '{"trips":[{"checklists":[{"items":[null]}]}]}']) {
  test('IO05 @P0 Отклонение файла ' + (raw || 'без данных'), async ({ page, stand }) => {
    await open(page, stand, original);
    await importFile(page, raw);
    await expect(page.getByText('Файл не похож на экспорт Tripper')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.trip-card')).toHaveCount(2);
    expect(await snapshot(page)).toEqual(original);
  });
}

test('IO12 @P0 Перенос между браузером и симулятором GAS', async ({ page, stand, gas }) => {
  const data = { version: 1, trips: [trip({
    places: [{ id: 'm', name: 'Музей', day: 1, lat: 35, lng: 139, cost: 200, currency: 'EUR' }],
    expenses: [{ id: 'e', name: 'Обед', amount: 300, currency: 'RUB' }],
    notes: [{ id: 'n', text: 'Встреча\nУ входа' }],
    checklists: [{ id: 'c', name: 'Сборы', items: [{ id: 'i', text: 'Книги', done: true, qty: 3 }] }],
    bookings: [{ id: 'b', title: 'Отель', start: '2027-03-20T15:00', lat: 35.2, lng: 139.2 }]
  }), original.trips[1]] };
  await open(page, stand, data);
  const localExport = await exportFile(page, page);
  await page.route('**/_api/load', route => route.fulfill({ json: { state: { trips: [] } } }), { times: 1 });
  await page.goto(gas.url);
  const app = page.frameLocator('iframe');
  await app.locator('#import-file').setInputFiles({ name: 'trip.json', mimeType: 'application/json', buffer: localExport });
  await expect(app.locator('.trip-card')).toHaveCount(2);
  await saved(app);
  await page.reload();
  await expect(app.locator('.trip-card')).toHaveCount(2);
  const gasExport = await exportFile(page, app);
  expect(JSON.parse(gasExport)).toEqual(JSON.parse(localExport));
  const fresh = await page.context().browser().newContext();
  try {
    const restored = await fresh.newPage();
    await open(restored, stand, { trips: [] });
    await restored.locator('#import-file').setInputFiles({ name: 'trip.json', mimeType: 'application/json', buffer: gasExport });
    await expect(restored.locator('.trip-card')).toHaveCount(2);
    await saved(restored);
    await restored.reload();
    expect(await snapshot(restored)).toEqual(JSON.parse(localExport));
  } finally {
    await fresh.close();
  }
});

async function exportFile(page, app) {
  await app.getByRole('button', { name: 'Меню' }).click();
  const download = page.waitForEvent('download');
  await app.getByText('Экспорт JSON').click();
  return readFile(await (await download).path());
}

test('SEC02 @P0 Экранирование атрибутов при импорте и перезагрузке', async ({ page, stand }) => {
  const marker = '"><img src=x onerror="window.qaMarker=1">';
  const data = { trips: [trip({
    id: marker, color: marker, emoji: marker,
    places: [{ id: marker, name: marker, day: 0 }],
    expenses: [{ id: marker, name: marker }],
    checklists: [{ id: marker, name: marker, items: [{ id: marker, text: marker }] }],
    bookings: [{ id: marker, title: marker }],
    notes: [{ id: marker, title: marker, text: marker }]
  })] };
  await open(page, stand, { trips: [] });
  await importFile(page, data);
  await expect(page.locator('.trip-card')).toHaveCount(1);
  await saved(page);
  const [stored] = (await snapshot(page)).trips;
  expect(stored.color).toBe('#3f52e3');
  expect(stored.emoji).toBe('🧳');
  for (const entity of [stored, ...stored.places, ...stored.expenses, ...stored.checklists,
    ...stored.checklists[0].items, ...stored.bookings, ...stored.notes]) {
    expect(entity.id).toMatch(/^[a-zA-Z0-9_-]+$/);
  }
  for (let i = 0; i < 2; i++) {
    await page.locator('.trip-card').click();
    for (const tab of ['itinerary', 'budget', 'packing', 'bookings', 'notes', 'map']) {
      await page.locator('.side a[href$="/' + tab + '"]').click();
      await expect(page.locator('#app img[src=x]')).toHaveCount(0);
      expect(await page.evaluate(() => window.qaMarker || 0)).toBe(0);
    }
    await page.locator('.brand').click();
    await page.reload();
  }
});
