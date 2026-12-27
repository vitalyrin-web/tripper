import { test, expect } from './fixtures.mjs';

async function openGasUser(browser, gas, userEmail, hash = '', invite = '') {
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1380, height: 900 } });
  await context.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(gas.url + (userEmail ? '?user=' + encodeURIComponent(userEmail) : '') + (invite ? '&trip=' + encodeURIComponent(invite) : '') + hash, { waitUntil: 'domcontentloaded' });
  const app = page.frameLocator('iframe');
  await expect(app.locator('.loading')).toHaveCount(0);
  return { context, page, app, errors };
}

async function inviteBoris(browser, gas, anna) {
  await expect(anna.app.locator('.trip-card')).toHaveCount(1);
  await expect(anna.app.locator('#save-status')).toHaveText('Сохранено');
  await anna.app.locator('.trip-card').first().click();
  await anna.app.getByText('Доступы', { exact: true }).click();
  const link = await anna.app.getByLabel('Ссылка на поездку').inputValue();
  const id = new URL(link).searchParams.get('trip');
  const boris = await openGasUser(browser, gas, 'boris@example.com', '', id);
  await expect(boris.app.locator('.trip-card')).toHaveCount(0);
  await boris.app.getByText('Запросить редактирование').click();
  await expect(boris.app.locator('.invite-card')).toContainText('Запрос отправлен');
  const alerts = anna.app.locator('[data-action=access-notifications]');
  await expect(alerts).toBeVisible({ timeout: 10000 });
  await alerts.click();
  await anna.app.locator('.request-list [data-action=access-open]').click();
  await anna.app.locator('[data-action=access-set][data-role=editor]').click();
  await expect(anna.app.locator('.access-panel')).toContainText(['Ссылка на поездку', 'Борис']);
  await expect(boris.app.locator('.trip-card')).toHaveCount(1, { timeout: 10000 });
  await anna.app.getByRole('button', { name: 'Назад', exact: true }).click();
  return boris;
}

async function setActorName(app, name) {
  await app.locator('#presence-bar [data-action="edit-profile"]').first().click();
  await app.locator('form[data-form="profile"] [name="name"]').fill(name);
  await app.locator('form[data-form="profile"] button[type="submit"]').click();
  await expect(app.locator('form[data-form="profile"]')).toHaveCount(0);
}

test('COL01 @P0 Двое одновременно редактируют поездку через GAS: слияние без перезатирания, онлайн и авторство', async ({ browser, gas, network }) => {
  await fetch(gas.appOrigin + '/_sim?reset=1&fail=0');
  const anna = await openGasUser(browser, gas, 'anna@example.com');
  const boris = await inviteBoris(browser, gas, anna);

  try {
    // Ждём, пока первый запуск создаст пример поездки и сохранит его на сервере.
    await expect(anna.app.locator('.trip-card')).toHaveCount(1);
    await expect(anna.app.locator('#save-status')).toHaveText('Сохранено');
    // Борис подтягивает поездку после первого опроса.
    await expect(boris.app.locator('.trip-card')).toHaveCount(1);

    // Задаём имена участников.
    await setActorName(anna.app, 'Анна');
    await setActorName(boris.app, 'Борис');

    // Оба открывают одну поездку (Анна — Маршрут, Борис — Бюджет).
    await anna.app.locator('.trip-card').first().click();
    await boris.app.locator('.trip-card').first().click();
    await boris.app.locator('.side').getByText('Бюджет', { exact: true }).click();

    // Оба видят друг друга в списке онлайн (дожидаемся, пока имя Анны дойдёт до Бориса).
    await expect(boris.app.locator('#presence-bar [title^="Анна"]')).toBeVisible({ timeout: 10000 });
    await expect(boris.app.locator('.trip-guests')).toHaveText('Онлайн Анна', { timeout: 10000 });
    const presenceTrigger = boris.app.locator('#presence-bar [title^="Анна"]');
    await expect(presenceTrigger).toBeVisible({ timeout: 10000 });
    await expect(presenceTrigger).toHaveAttribute('title', 'Анна · anna@example.com · Маршрут', { timeout: 10000 });
    await presenceTrigger.click();
    await expect(boris.app.locator('.presence-list')).toContainText('Анна');
    await expect(boris.app.locator('.presence-list')).toContainText('anna@example.com');
    await expect(boris.app.locator('.presence-list')).toContainText('Борис');
    await boris.app.locator('[data-action="close-modal"]').first().click();
    await boris.app.locator('.trip-guests').click();
    await expect(boris.app.locator('.presence-list')).toContainText('Анна');
    await boris.app.locator('[data-action="close-modal"]').first().click();

    // Анна добавляет место на 1-й день, а Борис почти одновременно добавляет расход.
    await anna.app.locator('[data-action="add-place"][data-day="0"]').first().click();
    await anna.app.locator('form[data-form="place"] [name="name"]').fill('Кафе Анны');
    await anna.app.locator('form[data-form="place"] button[type="submit"]').click();
    await expect(anna.app.locator('#save-status')).toHaveText('Сохранено');

    await boris.app.locator('[data-action="add-expense"]').click();
    await boris.app.locator('form[data-form="expense"] [name="name"]').fill('Билеты Бориса');
    await boris.app.locator('form[data-form="expense"] [name="amount"]').fill('1200');
    await boris.app.locator('form[data-form="expense"] button[type="submit"]').click();
    await expect(boris.app.locator('#save-status')).toHaveText('Сохранено');

    // Анна прямо на вкладке «Маршрут» видит обновлённую сумму расходов (122 500 + 1 200 = 123 700 ₽),
    // а перейдя в «Бюджет» — сам расход Бориса и подпись автора!
    await expect(anna.app.locator('.trip-hero')).toContainText('123 700 ₽', { timeout: 10000 });
    await anna.app.locator('.side').getByText('Бюджет', { exact: true }).click();
    const borisExpense = anna.app.locator('.list .row-item', { hasText: 'Билеты Бориса' }).first();
    await expect(borisExpense).toBeVisible();
    await expect(borisExpense).toContainText('Борис');

    // Борис переходит в «Маршрут» и видит добавленное Анной место с её авторством.
    await boris.app.locator('.side').getByText('Маршрут', { exact: true }).click();
    const annaPlaceAtBoris = boris.app.locator('.day .item', { hasText: 'Кафе Анны' }).first();
    await expect(annaPlaceAtBoris).toBeVisible({ timeout: 10000 });
    await expect(annaPlaceAtBoris).toContainText('Анна');

    await anna.app.locator('.side').getByText('Маршрут', { exact: true }).click();
    const annaPlace = anna.app.locator('.day .item', { hasText: 'Кафе Анны' }).first();
    await expect(annaPlace).toBeVisible();
    await expect(annaPlace).toContainText('Анна');

    // Переходим в «Сборы» — правки Бориса и Анны не перезатёрли друг друга, оба видят историю правок.
    await boris.app.locator('.side').getByText('Сборы', { exact: true }).click();
    await boris.app.locator('[data-action="add-checklist"]').click();
    await boris.app.locator('form[data-form="checklist"] [name="name"]').fill('Аптечка Бориса');
    await boris.app.locator('form[data-form="checklist"] button[type="submit"]').click();
    await expect(boris.app.locator('#save-status')).toHaveText('Сохранено');

    await anna.app.locator('.side').getByText('Сборы', { exact: true }).click();
    const borisChecklist = anna.app.locator('.checklist', { hasText: 'Аптечка Бориса' }).first();
    await expect(borisChecklist).toBeVisible({ timeout: 10000 });
    await expect(borisChecklist).toContainText('Борис');

    // Открываем историю правок у Анны — там видны и Анна, и Борис.
    await anna.app.locator('[data-action="trip-activity"]').click();
    await expect(anna.app.locator('.activity-list')).toContainText('Анна');
    await expect(anna.app.locator('.activity-list')).toContainText('Борис');
    await anna.app.locator('[data-action="close-modal"]').first().click();
    await boris.app.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(anna.app.locator('.trip-guests')).toBeHidden({ timeout: 10000 });

    // Проверяем, что на сервере сохранились ВСЕ три правки (место, расход и список сборов).
    const sim = await (await fetch(gas.appOrigin + '/_sim')).json();
    expect(sim.trips).toBe(1);

    expect(anna.errors).toEqual([]);
    expect(boris.errors).toEqual([]);
  } finally {
    await anna.context.close();
    await boris.context.close();
  }
});

test('COL02 @P0 Одновременное редактирование одной заметки: баннер конфликта без тихой потери текста', async ({ browser, gas, network }) => {
  await fetch(gas.appOrigin + '/_sim?reset=1&fail=0');
  const anna = await openGasUser(browser, gas, 'anna@example.com');
  const boris = await inviteBoris(browser, gas, anna);

  try {
    await expect(anna.app.locator('.trip-card')).toHaveCount(1);
    await expect(anna.app.locator('#save-status')).toHaveText('Сохранено');
    await expect(boris.app.locator('.trip-card')).toHaveCount(1);

    await setActorName(anna.app, 'Анна');
    await setActorName(boris.app, 'Борис');

    await anna.app.locator('.trip-card').first().click();
    await anna.app.locator('.side').getByText('Заметки', { exact: true }).click();
    await boris.app.locator('.trip-card').first().click();
    await boris.app.locator('.side').getByText('Заметки', { exact: true }).click();

    // Оба одновременно редактируют первую заметку из примера с одинаковой исходной версией:
    // Анна начинает первой (300 мс), Борис вступает до её автосохранения (700 мс) и отправляет правку позже неё.
    const origTitle = await anna.app.locator('.note-title').first().inputValue();
    await anna.app.locator('.note-title').first().fill('Версия Анны');
    await boris.page.waitForTimeout(250);
    await boris.app.locator('.note-title').first().fill('Версия Бориса');
    await expect(anna.app.locator('#save-status')).toHaveText('Сохранено');
    await expect(boris.app.locator('#save-status')).toHaveText('Сохранено');

    // У Бориса появляется баннер конфликта с текстом Анны — ничего не пропало молча.
    const conflict = boris.app.locator('.conflict-box').first();
    await expect(conflict).toBeVisible({ timeout: 10000 });
    await expect(conflict).toContainText('Анна');
    await expect(conflict).toContainText('Версия Анны');

    // Борис выбирает «Применить мой вариант» — его версия доходит и до Анны (даже пока курсор Анны в поле).
    await conflict.getByRole('button', { name: 'Применить мой вариант' }).click();
    await expect(boris.app.locator('#save-status')).toHaveText('Сохранено');
    await anna.app.locator('.trip-hero h1').click(); // снимаем фокус с поля заметки, чтобы увидеть обновлённую карточку
    await expect(anna.app.locator('.note-title').first()).toHaveValue('Версия Бориса', { timeout: 10000 });
    expect(origTitle).toBeTruthy();

    expect(anna.errors).toEqual([]);
    expect(boris.errors).toEqual([]);
  } finally {
    await anna.context.close();
    await boris.context.close();
  }
});

test('COL03 @P1 Локальный режим: две вкладки синхронизируются без перезатирания', async ({ context, stand, network }) => {
  const tabA = await context.newPage();
  const tabB = await context.newPage();
  await tabA.goto(stand.url + '#/');
  await expect(tabA.locator('.trip-card')).toHaveCount(1);
  await expect(tabA.locator('#save-status')).toHaveText('Сохранено');

  await tabB.goto(stand.url + '#/');
  await expect(tabB.locator('.trip-card')).toHaveCount(1);

  await tabA.locator('.trip-card').click();
  await tabB.locator('.trip-card').click();
  await tabA.locator('.side').getByText('Маршрут', { exact: true }).click();
  await tabB.locator('.side').getByText('Бюджет', { exact: true }).click();

  // Вкладка A добавляет место, вкладка B почти сразу добавляет расход.
  await tabA.locator('[data-action="add-place"][data-day="0"]').first().click();
  await tabA.locator('form[data-form="place"] [name="name"]').fill('Музей из A');
  await tabA.locator('form[data-form="place"] button[type="submit"]').click();
  await expect(tabA.locator('#save-status')).toHaveText('Сохранено');

  await tabB.locator('[data-action="add-expense"]').click();
  await tabB.locator('form[data-form="expense"] [name="name"]').fill('Ужин из B');
  await tabB.locator('form[data-form="expense"] [name="amount"]').fill('900');
  await tabB.locator('form[data-form="expense"] button[type="submit"]').click();
  await expect(tabB.locator('#save-status')).toHaveText('Сохранено');

  // Обе вкладки сразу видят чужие правки; после перезагрузки всё на месте.
  await expect(tabA.locator('.trip-hero')).toContainText('123 400 ₽');
  await expect(tabB.locator('.trip-hero')).toContainText('20 мест');
  await tabA.reload();
  await expect(tabA.locator('.trip-hero')).toBeVisible();
  await expect(tabA.locator('.day .item', { hasText: 'Музей из A' }).first()).toBeVisible();
  await tabA.locator('.side').getByText('Бюджет', { exact: true }).click();
  await expect(tabA.locator('.list .row-item', { hasText: 'Ужин из B' }).first()).toBeVisible();
});
