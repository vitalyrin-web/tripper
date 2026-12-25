import { test, expect, trip, open, saved, snapshot } from './fixtures.mjs';

test('NAV01 @P0 Первый запуск и повторная загрузка примера', async ({ page, stand }) => {
  await open(page, stand);
  await expect(page.locator('.trip-card')).toHaveText(/Токио за 5 дней/);
  await expect(page.getByText(/Это пример поездки/)).toBeVisible();
  await saved(page);
  const initial = await snapshot(page);
  expect(initial.trips).toHaveLength(1);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(page.locator('.trip-card')).toHaveCount(1);
    await expect(page.getByText(/Это пример поездки/)).toHaveCount(0);
    expect(await snapshot(page)).toEqual(initial);
  }
  expect(await page.evaluate(() => typeof window.L)).toBe('undefined');
});

test('NAV03 @P0 Удаление последней поездки сохраняет пустой список', async ({ page, stand }) => {
  await open(page, stand, { version: 1, trips: [] });
  await expect(page.getByText(/Пока пусто/)).toBeVisible();
  await page.getByText('Новое путешествие').click();
  await page.locator('[name=name]').fill('Тест');
  await page.getByRole('button', { name: 'Создать' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Удалить поездку' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(page.getByText(/Пока пусто/)).toBeVisible();
  expect(await snapshot(page)).toEqual({ version: 1, trips: [] });
});

for (const raw of ['{', 'null', '{}', '{"trips":[null]}']) {
  test('ST01 @P0 Повреждённое хранилище ' + raw, async ({ page, stand }) => {
    await open(page, stand, raw);
    await expect(page.getByRole('alert')).toContainText('повреждены');
    await page.getByText('Повторить').click();
    await expect(page.getByRole('alert')).toContainText('повреждены');
    expect(await page.evaluate(() => localStorage.getItem('tripper.v1'))).toBe(raw);
    await page.evaluate(data => localStorage.setItem('tripper.v1', JSON.stringify(data)), { trips: [trip()] });
    await page.getByText('Повторить').click();
    await expect(page.locator('.trip-card')).toHaveText(/Север/);
  });
}

test('ST02 @P0 Сброс повреждённого состояния только после подтверждения', async ({ page, stand }) => {
  await open(page, stand, 'null');
  await page.getByText('Начать заново').click();
  await page.getByText('Отмена').click();
  expect(await page.evaluate(() => localStorage.getItem('tripper.v1'))).toBe('null');
  await page.getByText('Начать заново').click();
  await page.getByText('Заменить данные').click();
  await saved(page);
  await page.reload();
  await expect(page.getByText(/Пока пусто/)).toBeVisible();
  expect(await snapshot(page)).toEqual({ version: 1, trips: [] });
});

test('ST03 @P0 Отказ в чтении не запускает сброс', async ({ page, stand }) => {
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'tripper.v1' && !sessionStorage.getItem('allowRead')) throw new Error('Нет доступа');
      return read.call(this, key);
    };
  });
  await open(page, stand, { trips: [trip()] });
  await expect(page.getByRole('alert')).toContainText('Нет доступа');
  await expect(page.getByText('Начать заново')).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('allowRead', 'yes'));
  await page.getByText('Повторить').click();
  await expect(page.locator('.trip-card')).toHaveText(/Север/);
});

test('ST04 @P0 Одна запись через 700 мс после последней правки', async ({ page, stand }) => {
  await page.clock.install({ time: new Date('2027-03-20T08:00:00Z') });
  await page.clock.pauseAt(new Date('2027-03-20T08:00:01Z'));
  await open(page, stand, { trips: [trip({ notes: [{ id: 'n', title: 'До' }] })] }, 'notes');
  await page.evaluate(() => {
    window.writes = [];
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'tripper.v1') window.writes.push(JSON.parse(value));
      return set.call(this, key, value);
    };
  });
  for (const text of ['A', 'B', 'C']) {
    await page.locator('.note-title').fill(text);
    if (text !== 'C') await page.clock.runFor(200);
  }
  await page.clock.runFor(699);
  await expect(page.locator('#save-status')).toHaveText('Сохранение…');
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  await page.clock.runFor(1);
  await saved(page);
  const writes = await page.evaluate(() => window.writes);
  expect(writes).toHaveLength(1);
  expect(writes[0].trips[0].notes[0].title).toBe('C');
});

test('ST05 @P0 Новые правки во время записи GAS', async ({ page, gas }) => {
  await page.clock.install({ time: new Date('2027-03-20T08:00:00Z') });
  await page.clock.pauseAt(new Date('2027-03-20T08:00:01Z'));
  const calls = [];
  const first = Promise.withResolvers();
  await page.route('**/_api/load', route => route.fulfill({ json: { state: { trips: [trip({ notes: [{ id: 'n' }] })] } } }));
  await page.route('**/_api/save', async route => {
    calls.push(route.request().postDataJSON());
    if (calls.length === 1) await first.promise;
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto(gas.url);
  const app = page.frameLocator('iframe');
  await app.getByText('Север').click();
  await app.getByText('Заметки', { exact: true }).click();
  const field = app.locator('.note-title');
  await field.fill('A');
  await page.clock.runFor(700);
  await expect.poll(() => calls.length).toBe(1);
  await field.fill('B');
  await field.fill('C');
  await page.clock.runFor(700);
  expect(calls).toHaveLength(1);
  await expect(app.locator('#save-status')).toHaveText('Сохранение…');
  first.resolve();
  await expect.poll(() => page.frame({ url: /\/echo/ }).evaluate(() => saving)).toBe(false);
  await page.clock.runFor(299);
  expect(calls).toHaveLength(1);
  await page.clock.runFor(1);
  await expect.poll(() => calls.length).toBe(2);
  await saved(app);
  expect(calls.map(s => s.trips[0].notes[0].title)).toEqual(['A', 'C']);
});

test('ST06 @P0 Восстановление после отказа localStorage по квоте', async ({ page, stand }) => {
  await page.clock.install({ time: new Date('2027-03-20T08:00:00Z') });
  await page.clock.pauseAt(new Date('2027-03-20T08:00:01Z'));
  await open(page, stand, { trips: [trip({ notes: [{ id: 'n', title: 'До' }] })] }, 'notes');
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    window.attempts = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'tripper.v1') {
        window.attempts++;
        if (window.attempts <= 3) throw new DOMException('Квота', 'QuotaExceededError');
      }
      return set.call(this, key, value);
    };
  });
  await page.locator('.note-title').fill('Изменение');
  await page.clock.runFor(700);
  for (const seconds of [2, 4]) {
    await expect(page.locator('#save-status')).toContainText('повтор через ' + seconds + ' с');
    await page.clock.fastForward(seconds * 1000);
  }
  await expect(page.locator('#save-status')).toContainText('повтор через 8 с');
  expect((await snapshot(page)).trips[0].notes[0].title).toBe('До');
  await page.locator('.note-title').fill('Последняя версия');
  await page.clock.runFor(700);
  await saved(page);
  await page.reload();
  await expect(page.locator('.note-title')).toHaveValue('Последняя версия');
});

test('ST07 @P1 Предел задержки и сброс после успешной записи', async ({ page, gas }) => {
  await page.clock.install({ time: new Date('2027-03-20T08:00:00Z') });
  await page.clock.pauseAt(new Date('2027-03-20T08:00:01Z'));
  let failures = true;
  let attempts = 0;
  await page.route('**/_api/save', route => {
    attempts++;
    return route.fulfill({ json: { ok: !failures } });
  });
  await page.goto(gas.url);
  const app = page.frameLocator('iframe');
  await expect(app.locator('#save-status')).toHaveText('Сохранение…');
  await page.clock.runFor(700);
  for (const seconds of [2, 4, 8, 16, 32, 60, 60]) {
    await expect(app.locator('#save-status')).toContainText('повтор через ' + seconds + ' с');
    const before = attempts;
    await page.clock.fastForward(seconds * 1000 - 1);
    expect(attempts).toBe(before);
    await page.clock.runFor(1);
    await expect.poll(() => attempts).toBe(before + 1);
  }
  await expect(app.locator('#save-status')).toContainText('повтор через 60 с');
  failures = false;
  await page.clock.fastForward(60000);
  await saved(app);
  failures = true;
  await app.locator('.trip-card').click();
  await app.locator('.side').getByText('Заметки').click();
  await app.locator('.note-title').first().fill('Новая правка');
  await page.clock.runFor(700);
  await expect(app.locator('#save-status')).toContainText('повтор через 2 с');
  await expect(app.locator('.toast')).toContainText('Не удалось сохранить');
});

for (const event of ['visibilitychange', 'pagehide', 'beforeunload']) {
  test('ST09 @P0 Немедленная запись при ' + event, async ({ page, stand }) => {
    await page.clock.install({ time: new Date('2027-03-20T08:00:00Z') });
    await page.clock.pauseAt(new Date('2027-03-20T08:00:01Z'));
    await open(page, stand, { trips: [trip({ notes: [{ id: 'n', title: 'До' }] })] }, 'notes');
    await page.locator('.note-title').fill('После');
    expect((await snapshot(page)).trips[0].notes[0].title).toBe('До');
    const allowed = await page.evaluate(type => {
      if (type === 'visibilitychange') {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        return document.dispatchEvent(new Event(type));
      }
      return window.dispatchEvent(new Event(type, { cancelable: true }));
    }, event);
    expect(allowed).toBe(true);
    await saved(page);
    expect((await snapshot(page)).trips[0].notes[0].title).toBe('После');
    await page.reload();
    await expect(page.locator('.note-title')).toHaveValue('После');
  });
}

for (const response of ['{}', '{"ok":false}', 'not json']) {
  test('ST08 @P0 Сервер не подтвердил запись ' + response, async ({ page, gas }) => {
    let count = 0;
    await page.route('**/_api/save', route => {
      count++;
      return count === 1 ? route.fulfill({ body: response }) : route.continue();
    });
    await page.goto(gas.url);
    const app = page.frameLocator('iframe');
    await expect(app.locator('#save-status')).toContainText('Ошибка сохранения');
    await saved(app);
    expect(count).toBe(2);
    await page.reload();
    await expect(app.locator('.trip-card')).toHaveText(/Токио за 5 дней/);
  });
}
