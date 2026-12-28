import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const everyTestRan = fileURLToPath(new URL('./e2e/every-test-ran-reporter.ts', import.meta.url));

export default defineConfig({
  testDir: 'e2e',
  // Not *.test.ts, so that `bun test` leaves these alone.
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  forbidOnly: true,
  reporter: [['list'], [everyTestRan]],
  use: {
    browserName: 'chromium',
    launchOptions: { executablePath: '/usr/bin/chromium' },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'phone',
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
      },
    },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
});
