import { chromium } from 'playwright';
import { setTimeout as sleep } from 'node:timers/promises';
import { mockNetwork } from '../stand.mjs';

export { sleep };

export async function openPage() {
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH
  });
  const context = await browser.newContext({ viewport: { width: 1380, height: 900 } });
  if (process.env.QA_LIVE !== '1') await mockNetwork(context);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.location().url + ' ' + message.text());
  });
  page.on('response', response => {
    if (response.status() >= 400) problems.push(response.url() + ' ' + response.status());
  });
  return { page, problems, close: () => browser.close() };
}
