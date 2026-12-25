import { test as base, expect } from '@playwright/test';
import { startStand, mockNetwork, seedStorage } from '../stand.mjs';

export const test = base.extend({
  stand: [async ({}, use) => {
    const server = await startStand();
    try { await use(server); } finally { await server.close(); }
  }, { scope: 'worker' }],
  gas: async ({}, use) => {
    const server = await startStand({ iframe: true });
    try { await use(server); } finally { await server.close(); }
  },
  network: [async ({ context, page }, use) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await mockNetwork(context);
    await use();
    expect(errors).toEqual([]);
  }, { auto: true }]
});

export { expect };

export function trip(fields = {}) {
  return {
    id: 't1', name: 'Север', destination: 'Токио', currency: 'RUB', budget: 1000,
    center: null, color: '#3f52e3', emoji: '🧳',
    start: '2027-03-20', end: '2027-03-22',
    places: [], expenses: [], checklists: [], bookings: [], notes: [], ...fields
  };
}

export async function open(page, stand, data, tab = '') {
  if (data !== undefined) await seedStorage(page, stand.url, data);
  await page.goto(stand.url + '#/' + (tab ? 'trip/t1/' + tab : ''), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.loading')).toHaveCount(0);
}

export async function saved(app) {
  await expect(app.locator('#save-status')).toHaveText('Сохранено');
}

export async function snapshot(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('tripper.v1')));
}

export async function submit(app, name) {
  const form = app.locator('form[data-form="' + name + '"]');
  await form.locator('button[type=submit]').click();
  await expect(form).toHaveCount(0);
}

export async function importFile(page, data) {
  await page.getByRole('button', { name: 'Меню' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Импорт JSON').click();
  await (await chooser).setFiles({
    name: 'trip.json', mimeType: 'application/json',
    buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))
  });
}
