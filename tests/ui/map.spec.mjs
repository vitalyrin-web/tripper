import { test, expect, trip, open, saved, snapshot } from './fixtures.mjs';

const data = { trips: [trip({ center: { lat: 35.68, lng: 139.76 } })] };

for (const suffix of ['js', 'css', '*']) {
  test('MAP02 @P1 Повторная загрузка Leaflet после сбоя ' + suffix, async ({ page, stand }) => {
    const pattern = '**/leaflet.' + suffix;
    await page.route(pattern, route => route.abort());
    await open(page, stand, data, 'map');
    await expect(page.getByText('Не удалось загрузить карту.')).toBeVisible();
    await page.unroute(pattern);
    await page.getByText('Повторить').click();
    await expect(page.locator('.leaflet-tile-loaded').first()).toBeVisible();
    await expect(page.locator('head script[src*="leaflet"]')).toHaveCount(1);
    await expect(page.locator('head link[href*="leaflet"]')).toHaveCount(1);
  });
}

test('MAP03 @P1 Переход в другую поездку при задержке загрузки карты', async ({ page, stand }) => {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  await page.route('**/leaflet.js', async route => {
    started.resolve();
    await response.promise;
    await route.fallback();
  });
  const second = trip({ id: 't2', name: 'Вторая', places: [{ id: 'p', day: 0, name: 'Музей', lat: 35, lng: 139 }] });
  await open(page, stand, { trips: [data.trips[0], second] }, 'map');
  await started.promise;
  await page.locator('.side').getByText('Заметки').click();
  await page.locator('.brand').click();
  await page.getByText('Вторая').click();
  await page.locator('.side').getByText('Карта').click();
  response.resolve();
  await expect(page.locator('.pin')).toHaveCount(1);
  await expect(page.locator('.pl-name')).toHaveText('Музей');
  await expect(page.locator('.leaflet-map-pane')).toHaveCount(1);
});

test('MAP12 @P1 Сохранение точки при отказе обратного поиска', async ({ page, stand }) => {
  let clicked;
  await page.route('**/reverse?**', route => {
    clicked = new URL(route.request().url()).searchParams;
    return route.fulfill({ status: 503 });
  });
  await open(page, stand, data, 'map');
  await expect(page.locator('.leaflet-tile-loaded').first()).toBeVisible();
  await page.getByText('Добавить по клику').click();
  await page.locator('#map').click();
  await page.locator('[name=name]').fill('Место без адреса');
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await saved(page);
  const place = (await snapshot(page)).trips[0].places[0];
  expect(place.day).toBeNull();
  expect(place.address).toBe('');
  expect(place.lat).toBe(Number(clicked.get('lat')));
  expect(place.lng).toBe(Number(clicked.get('lon')));
  await page.reload();
  await expect(page.locator('.pin')).toHaveCount(1);
});

for (const status of [200, 429]) {
  test('MAP17 @P1 Резервный поиск после ответа Nominatim ' + status, async ({ page, stand }) => {
    await page.route('**/search?**', route => route.fulfill({ status, json: [] }));
    await open(page, stand, data, 'itinerary');
    await page.locator('[data-action=add-place]').first().click();
    const search = page.locator('#place-search');
    await search.fill('Сибуя');
    await search.press('Enter');
    await expect(page.locator('#place-search-results button')).toContainText('Сибуя');
    await page.route('**/api/?**', route => route.abort());
    await search.fill('Новый запрос');
    await search.press('Enter');
    await expect(page.locator('#place-search-results')).toContainText('заполните поля вручную');
    await page.locator('[name=name]').fill('Вручную');
    await page.locator('form[data-form=place] button[type=submit]').click();
    await expect(page.locator('.item')).toContainText('Вручную');
  });
}

test('MAP13 @P1 Запоздалый ответ не открывает устаревшую форму', async ({ page, stand }) => {
  const first = Promise.withResolvers();
  const pending = Promise.withResolvers();
  let count = 0;
  await page.route('**/reverse?**', async route => {
    count++;
    const name = count === 1 ? 'A' : 'B';
    if (count === 1) {
      first.resolve();
      await pending.promise;
    }
    await route.fulfill({ json: { lat: '35', lon: '139', display_name: name } });
  });
  await open(page, stand, data, 'map');
  await expect(page.locator('.leaflet-tile-loaded').first()).toBeVisible();
  await page.getByText('Добавить по клику').click();
  await page.locator('#map').click({ position: { x: 100, y: 200 } });
  await first.promise;
  await page.locator('#map').click({ position: { x: 250, y: 220 } });
  await expect(page.locator('[name=name]')).toHaveValue('B');
  const late = page.waitForResponse(r => r.url().includes('/reverse?'));
  pending.resolve();
  await (await late).finished();
  await expect(page.locator('[name=name]')).toHaveValue('B');
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('MAP19 @P1 Кэш запроса и общий интервал прямого и обратного поиска', async ({ page, stand }) => {
  const requests = [];
  await page.route('https://nominatim.openstreetmap.org/**', route => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    if (url.searchParams.get('q')?.startsWith('Пусто')) return route.fulfill({ json: [] });
    return route.fallback();
  });
  await page.route('https://photon.komoot.io/**', route => route.fulfill({ json: { features: [] } }));
  await page.clock.install({ time: new Date('2027-03-20T08:00:00Z') });
  await page.clock.pauseAt(new Date('2027-03-20T08:00:01Z'));
  await open(page, stand, data, 'map');
  await expect(page.locator('.leaflet-tile-pane')).toBeAttached();
  const search = page.locator('#map-search');
  await search.fill('Сибуя');
  await search.press('Enter');
  await expect(page.locator('#map-search-results button')).toContainText('Сибуя');
  await search.press('Enter');
  await expect(page.locator('#map-search-results button')).toContainText('Сибуя');
  expect(requests).toEqual(['/search']);
  await search.clear();
  await page.getByText('Добавить по клику').click();
  await page.locator('#map').click();
  await page.clock.runFor(999);
  expect(requests).toEqual(['/search']);
  await page.clock.runFor(1);
  await expect(page.locator('form[data-form=place]')).toBeVisible();
  expect(requests).toEqual(['/search', '/reverse']);
  await page.getByText('Отмена').click();
  await search.fill('Пусто');
  for (let i = 0; i < 2; i++) {
    await search.press('Enter');
    await page.clock.runFor(1000);
    await expect(page.locator('#map-search-results')).toContainText('заполните поля вручную');
  }
  expect(requests).toEqual(['/search', '/reverse', '/search', '/search']);
});
