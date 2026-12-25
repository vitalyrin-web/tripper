import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './ui',
  fullyParallel: true,
  workers: 3,
  timeout: 30000,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    launchOptions: { executablePath: process.env.CHROME_PATH },
    locale: 'ru-RU',
    viewport: { width: 1380, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  }
});
