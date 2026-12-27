import { test, expect, trip, open, saved } from './fixtures.mjs';

test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

for (const width of [320, 375, 390, 414]) {
  test.describe('Экран ' + width + ' px', () => {
    test.use({ viewport: { width, height: 812 } });

    test('UI01 @P1 Горизонтальная прокрутка и доступность всех разделов', async ({ page, stand }) => {
      const data = trip({
        places: [{ id: 'm', name: 'Парк', day: 0, address: 'Длинный адрес '.repeat(8), notes: 'Заметка '.repeat(10) }],
        expenses: [{ id: 'e', name: 'Транспорт', amount: 450, note: 'Комментарий '.repeat(8) }]
      });
      await open(page, stand, { trips: [data] });
      const checkWidth = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      };
      await checkWidth();
      await page.locator('.trip-card').tap();
      const links = page.locator('.side a');
      await expect(links).toHaveCount(6);
      for (let i = 0; i < 6; i++) {
        const link = links.nth(i);
        await link.tap();
        await expect(link).toHaveClass(/active/);
        if (i === 1) await expect(page.locator('.leaflet-tile-pane')).toBeAttached();
        await checkWidth();
      }
    });

    test('UI02 @P1 Навигация при повороте телефона', async ({ page, stand }) => {
      await open(page, stand, { trips: [trip()] }, 'itinerary');
      const nav = page.locator('.side');
      await expect(nav).toHaveCSS('position', 'fixed');
      await expect(nav.locator('a')).toHaveText(
        ['Маршрут', 'Карта', 'Бюджет', 'Сборы', 'Брони', 'Заметки'], { useInnerText: true }
      );
      const fits = await nav.locator('a').evaluateAll(links => links.every(link => link.scrollWidth <= link.clientWidth + 1));
      expect(fits).toBe(true);
      await nav.getByText('Бюджет').tap();
      await page.setViewportSize({ width: 812, height: width });
      await expect(nav.locator('.active')).toHaveText('Бюджет');
      await expect(nav).toBeInViewport();
      await nav.getByText('Заметки').tap();
      await expect(page.getByText('Новая заметка')).toBeVisible();
    });
  });
}

for (const width of [320, 390]) {
  test('UI04 @P1 Сборы на сенсорном экране ' + width + ' px', async ({ page, stand }) => {
    await page.setViewportSize({ width, height: 812 });
    const checklists = [{ id: 'c', name: 'Длинное название списка для зимней поездки', items: [
      { id: 'i', text: 'Термобельё и запасные носки', qty: 98 }
    ] }];
    await open(page, stand, { trips: [trip({ checklists })] }, 'packing');
    await page.locator('[data-action=qty-inc]').tap();
    await expect(page.locator('.cl-items .qty-input')).toHaveValue('99');
    await page.locator('.cl-items label').tap();
    await expect(page.locator('.cl-head')).toContainText('99/99');
    await page.locator('.cl-add [name=text]').fill('Паспорт');
    await page.locator('.cl-add button').tap();
    await expect(page.locator('.cl-head')).toContainText('99/100');
    await page.locator('[data-action=delete-item][data-id=i]').tap();
    await saved(page);
    await expect(page.locator('.cl-head')).toContainText('0/1');
    await expect(page.locator('.cl-text')).toHaveText('Паспорт');
    await page.getByRole('button', { name: 'Поделиться списком' }).tap();
    await page.getByLabel('Формат', { exact: true }).selectOption('keep');
    await expect(page.getByLabel('Текст списка')).toHaveValue(checklists[0].name + '\n\n☐ Паспорт');
    await expect(page.getByRole('link', { name: 'Открыть Google Keep' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  });
}
