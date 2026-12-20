// Records a ~40 s portfolio walkthrough of JobFlow into demo/jobflow-demo.webm.
//
// Usage (in two terminals):
//   1. npm run dev -- -p 3100        (or: npm run build && npm run start -- -p 3100)
//   2. npm run record-demo
//
// Privacy: everything runs in Demo Mode with the built-in sample data, in a fresh
// browser profile. It never signs in, so no real jobs, emails or Sheet links appear.
// Options (environment variables):
//   DEMO_BASE_URL  app address        (default http://localhost:3100)
//   DEMO_THEME     light | dark       (default light)
//   DEMO_SIZE      720 | 1080         (default 1080: the 1280x720 layout zoomed 1.5x)
import { chromium } from '@playwright/test';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';

const BASE = process.env.DEMO_BASE_URL ?? 'http://localhost:3100';
const THEME = process.env.DEMO_THEME === 'dark' ? 'dark' : 'light';
const HD = process.env.DEMO_SIZE !== '720';
const OUT_DIR = 'demo';
const OUT_FILE = path.join(OUT_DIR, 'jobflow-demo.webm');
// Layout is always 1280x720 CSS px. For 1080p the page is zoomed 1.5x into a 1920x1080 viewport,
// so text renders sharp instead of being upscaled (Playwright records at viewport size).
const ZOOM = HD ? 1.5 : 1;
const VIEWPORT = HD ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
const VIDEO = VIEWPORT;

// A realistic confirmation that contains an "unfortunately" disclaimer. It must parse as Applied.
const SAMPLE_EMAIL = {
  from: 'Konica Minolta via TalentCloud.ai <no-reply@talentcloud.ai>',
  subject: '[286264] Application for the position of Odoo Developer (Junior)',
  body: [
    'Dear Candidate,',
    '',
    'Your application for the Odoo Developer (Junior) position has been successfully submitted to our hiring team.',
    '',
    'Please be informed that we have several applicants and unfortunately, may not be able to personally answer each one. Therefore, only qualified candidates will be notified.',
    '',
    'Thank you for your interest in Konica Minolta.',
  ].join('\n'),
};

// Seen in the video as a soft dot, because headless recordings have no mouse pointer.
const CURSOR_SCRIPT = () => {
  const add = () => {
    if (document.getElementById('demo-cursor')) return;
    const dot = document.createElement('div');
    dot.id = 'demo-cursor';
    Object.assign(dot.style, {
      position: 'fixed', left: '0', top: '0', width: '22px', height: '22px', margin: '-11px 0 0 -11px',
      borderRadius: '50%', background: 'rgba(234, 88, 12, 0.35)', border: '2px solid rgba(234, 88, 12, 0.9)',
      pointerEvents: 'none', zIndex: '2147483647', transition: 'transform 120ms ease', transform: 'translate(-100px,-100px)',
    });
    document.documentElement.appendChild(dot);
    let x = -100, y = -100;
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; dot.style.transform = `translate(${x}px,${y}px)`; }, true);
    addEventListener('mousedown', () => { dot.style.transform = `translate(${x}px,${y}px) scale(0.7)`; }, true);
    addEventListener('mouseup', () => { dot.style.transform = `translate(${x}px,${y}px)`; }, true);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', add);
  else add();
};

function setDemoMode([theme]) {
  localStorage.setItem('jobflow:demo-mode', '1');
  localStorage.setItem('jobflow:theme', theme);
}

/** Zooms the page and hides the Next.js dev badge, which is not part of the app. */
function stagePage([zoom]) {
  const css = `body{zoom:${zoom}} nextjs-portal{display:none!important}`;
  const add = () => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head ?? document.documentElement).appendChild(style);
  };
  if (document.documentElement) add();
  else addEventListener('DOMContentLoaded', add);
}

const pause = (page, ms) => page.waitForTimeout(ms);

/** Glides the cursor to the element's centre, then clicks it. */
async function glideClick(page, locator, { steps = 30, after = 500 } = {}) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element is not visible');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
  await pause(page, 250);
  await locator.click();
  await pause(page, after);
}

async function glideTo(page, locator, steps = 30) {
  const box = await locator.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}

/** Smooth window scroll so viewers can follow. */
async function smoothScroll(page, top, ms = 1200) {
  await page.evaluate(([to, duration]) => new Promise((done) => {
    const from = scrollY, start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      scrollTo(0, from + (to - from) * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2));
      t < 1 ? requestAnimationFrame(step) : done();
    };
    requestAnimationFrame(step);
  }), [top, ms]);
}

async function scrollToElement(page, locator, offset = 80, ms = 1200) {
  const top = await locator.evaluate((el, off) => el.getBoundingClientRect().top + scrollY - off, offset);
  await smoothScroll(page, Math.max(0, top), ms);
}

const browser = await chromium.launch();
const started = Date.now();
try {
  // 1. Off camera: load the sample data and run the simulated email sync once, so the board,
  //    the Daily Digest and a job's activity timeline already show Auto-Track's work. Visiting
  //    each page first also makes the dev server compile it, so the video has no long loads.
  const prep = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await prep.addInitScript(setDemoMode, [THEME]);
  const prepPage = await prep.newPage();
  await prepPage.goto(`${BASE}/sync`);
  await prepPage.getByRole('button', { name: 'Simulate email sync' }).click();
  await prepPage.getByTestId('sync-summary').waitFor();
  for (const route of ['/', '/board', '/jobs/sample-5']) {
    await prepPage.goto(BASE + route);
    await prepPage.waitForLoadState('networkidle');
  }
  const storageState = await prep.storageState();
  await prep.close();

  // 2. On camera.
  await mkdir(OUT_DIR, { recursive: true });
  const context = await browser.newContext({ viewport: VIEWPORT, storageState, recordVideo: { dir: OUT_DIR, size: VIDEO } });
  await context.addInitScript(setDemoMode, [THEME]);
  await context.addInitScript(stagePage, [ZOOM]);
  await context.addInitScript(CURSOR_SCRIPT);
  const page = await context.newPage();
  const nav = (name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });
  const W = VIEWPORT.width, H = VIEWPORT.height;

  // Dashboard overview: KPI cards, Daily Digest, chart and Top Priority Roles.
  await page.goto(`${BASE}/`);
  await page.getByText('Top Priority Roles').first().waitFor();
  await page.mouse.move(W * 0.5, H * 0.5);
  await pause(page, 1800); // chart animation + a moment to read the KPI cards
  await glideTo(page, page.getByText('Average Match Score').first(), 25);
  await pause(page, 900);
  await scrollToElement(page, page.getByText('Daily Digest & Action Required').first(), 90 * ZOOM, 1000);
  await pause(page, 1600);
  await scrollToElement(page, page.getByText('Top Priority Roles').first(), 90 * ZOOM, 1000);
  await pause(page, 1600);

  // Kanban board: glide across the status columns.
  await glideClick(page, nav('Board'), { after: 0 });
  const board = page.getByTestId('board');
  await board.waitFor();
  await pause(page, 1000);
  await board.evaluate((el) => new Promise((done) => {
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 0) return done();
    el.style.scrollSnapType = 'none';
    const start = performance.now(), duration = 2600;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      el.scrollLeft = max * 0.62 * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
      t < 1 ? requestAnimationFrame(step) : done();
    };
    requestAnimationFrame(step);
  }));
  await pause(page, 700);
  await board.evaluate((el) => el.scrollTo({ left: 0, behavior: 'smooth' }));
  await pause(page, 900);

  // Open one job (Cobalt Health, moved to Assessment by an email): score, notes and timeline.
  const card = page.getByTestId('column-Assessment').getByTestId('job-card').filter({ hasText: 'Cobalt Health' });
  await glideClick(page, card.getByRole('link').first(), { after: 0 });
  await page.getByTestId('activity-log').waitFor();
  await pause(page, 1400);
  await scrollToElement(page, page.getByTestId('activity-log'), 120 * ZOOM, 1000);
  await pause(page, 2000);

  // Sync Center: the Google Sheets and Gmail cards side by side, then back up to the parser.
  await glideClick(page, nav('Sync'), { after: 0 });
  await page.getByTestId('gmail-card').waitFor();
  await pause(page, 700);
  await scrollToElement(page, page.getByTestId('sheets-card'), H - 260 * ZOOM, 1100);
  await glideTo(page, page.getByTestId('sheets-card'), 20);
  await pause(page, 900);
  await glideTo(page, page.getByTestId('gmail-card'), 20);
  await pause(page, 1000);

  // Parse a pasted confirmation email: Applied, not Rejected, with company and role extracted.
  const pasteForm = page.getByRole('region', { name: 'Parse a pasted email' });
  await scrollToElement(page, page.getByRole('heading', { name: 'Parse a pasted email' }), 80 * ZOOM, 1000);
  await pause(page, 400);
  const from = pasteForm.getByLabel('From');
  await glideClick(page, from, { steps: 20, after: 100 });
  await from.fill(SAMPLE_EMAIL.from);
  const subject = pasteForm.getByLabel('Subject');
  await glideClick(page, subject, { steps: 20, after: 100 });
  await subject.pressSequentially(SAMPLE_EMAIL.subject, { delay: 14 });
  const body = pasteForm.getByLabel('Email body');
  await glideClick(page, body, { steps: 20, after: 150 });
  await body.fill(SAMPLE_EMAIL.body); // "pasted"
  await pause(page, 900);
  await glideClick(page, pasteForm.getByRole('button', { name: 'Parse email' }), { steps: 20, after: 0 });
  const preview = page.getByTestId('parse-preview');
  await preview.waitFor();
  await scrollToElement(page, preview, 140 * ZOOM, 900);
  await glideTo(page, preview.getByText('Applied').first(), 20);
  await pause(page, 1600);
  await glideTo(page, preview.getByText('Konica Minolta').first(), 15);
  await pause(page, 1400);

  // Pending review: queue the parsed email, select both, add them as new jobs in one batch.
  await glideClick(page, preview.getByRole('button', { name: 'Add to Pending review' }), { steps: 20, after: 600 });
  await scrollToElement(page, page.getByRole('heading', { name: /Pending review/ }), 80 * ZOOM, 900);
  await pause(page, 700);
  await glideClick(page, page.getByTestId('pending-batch-bar').getByText('Select all'), { steps: 25, after: 800 });
  await glideClick(page, page.getByRole('button', { name: /Add selected as new jobs/ }), { steps: 25, after: 1800 });

  // End on the dashboard.
  await glideClick(page, nav('Dashboard'), { after: 0 });
  await page.getByText('Top Priority Roles').first().waitFor();
  await page.mouse.move(W * 0.92, H * 0.9, { steps: 20 });
  await pause(page, 2800);

  const video = page.video();
  await context.close(); // finishes writing the video
  await rm(OUT_FILE, { force: true });
  await rename(await video.path(), OUT_FILE);
  console.log(`Saved ${OUT_FILE} (${VIDEO.width}x${VIDEO.height}, about ${Math.round((Date.now() - started) / 1000)} s including setup)`);
} finally {
  await browser.close();
}
