// Captures the README screenshots into docs/screenshots/.
//
// Usage (in two terminals):
//   1. npm run build && npm run start -- -p 3100
//   2. npm run screenshots
//
// Uses the seeded demo data (a fresh browser context each time), so the images
// never contain your real applications.
import { chromium, devices } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const BASE = process.env.SCREENSHOT_BASE_URL ?? 'http://localhost:3100';
const OUT = 'docs/screenshots';

const shots = [
  { file: 'dashboard.png', path: '/', theme: 'light', wait: 'Top Priority Roles', context: { viewport: { width: 1440, height: 900 } } },
  { file: 'board.png', path: '/board', theme: 'light', wait: 'Add job', context: { viewport: { width: 1440, height: 900 } } },
  { file: 'mobile.png', path: '/board', theme: 'dark', wait: 'Add job', context: { ...devices['iPhone 13'] } },
];

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const s of shots) {
    const context = await browser.newContext({ deviceScaleFactor: 2, ...s.context });
    // Set the theme before the app's own script reads it, so there is no flash.
    await context.addInitScript((theme) => localStorage.setItem('jobflow:theme', theme), s.theme);
    const page = await context.newPage();
    await page.goto(BASE + s.path);
    await page.getByText(s.wait).first().waitFor();
    if (s.path === '/') {
      // Recharts grows the bars in over ~1.5s; wait for them, then for the animation to end.
      await page.locator('.recharts-bar-rectangle path').first().waitFor();
      await page.waitForTimeout(2000);
    } else {
      await page.waitForTimeout(400);
    }
    await page.screenshot({ path: `${OUT}/${s.file}` });
    console.log(`saved ${OUT}/${s.file}`);
    await context.close();
  }
} finally {
  await browser.close();
}
