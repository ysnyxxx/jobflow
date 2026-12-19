import { defineConfig, devices } from '@playwright/test';

// Not 3100: that is the dev server port (GOOGLE_REDIRECT_URI), and a running dev server would be reused.
const PORT = Number(process.env.PORT ?? 3200);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

/**
 * E2E tests run against a production build in local (localStorage) mode, so they need no
 * Firebase project and each test starts from the seeded sample data in a fresh browser context.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  timeout: 60_000,
  workers: process.env.CI ? 2 : 3,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Library tests (parser, matcher): no browser needed, run once.
    { name: 'unit', testMatch: /unit\/.*\.spec\.ts/ },
    // API route guards against the running server: run once.
    { name: 'api', testMatch: /api\/.*\.spec\.ts/ },
    // Every E2E flow runs on desktop and mobile, in light and dark (System theme follows colorScheme).
    ...(['light', 'dark'] as const).flatMap((colorScheme) => [
      {
        name: `desktop-${colorScheme}`,
        testIgnore: /(unit|api)\//,
        use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, colorScheme },
      },
      { name: `mobile-${colorScheme}`, testIgnore: /(unit|api)\//, use: { ...devices['Pixel 7'], colorScheme } },
    ]),
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npm run build && npm run start -- -p ${PORT}`,
        url: baseURL,
        timeout: 240_000,
        reuseExistingServer: !process.env.CI,
        // Demo mode, and no real secrets: process env wins over .env.local, so blank values keep the
        // tests away from your Firestore, Gmail and Gemini quota even when .env.local has them.
        env: {
          NEXT_PUBLIC_DATA_MODE: 'local',
          GEMINI_API_KEY: '',
          GOOGLE_CLIENT_ID: '',
          GOOGLE_CLIENT_SECRET: '',
          FIREBASE_PRIVATE_KEY: '',
          CRON_SECRET: '',
          GOOGLE_SHEET_ID: '',
        },
      },
});
