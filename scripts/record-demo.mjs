// Records a ~65 s captioned portfolio walkthrough of JobFlow, centred on Gmail Auto-Sync.
//
// Usage (in two terminals):
//   1. npm run dev -- -p 3100        (or: npm run build && npm run start -- -p 3100)
//   2. npm run record-demo           captioned video  -> demo/jobflow-demo.mp4 + .srt
//      npm run record-demo:clean     same, no captions -> demo/jobflow-demo-clean.mp4 + .srt
//
// Converts to MP4 when ffmpeg is installed (otherwise keeps the .webm). The .srt holds the
// captions with their real timings, for restyling them in CapCut or DaVinci Resolve.
//
// Privacy: everything runs in Demo Mode with the built-in sample data, in a fresh browser
// profile. It never signs in, so no real jobs, emails or Sheet links appear. The "inbox" is
// the five sample emails of the Simulate email sync button, which stands in for Gmail.
//
// Options (environment variables):
//   DEMO_BASE_URL  app address              (default http://localhost:3100)
//   DEMO_THEME     light | dark             (default light)
//   DEMO_SIZE      720 | 1080               (default 1080: the 1280x720 layout zoomed 1.5x)
//   DEMO_CAPTIONS  on | off                 (default on)
//   FFMPEG         path to ffmpeg           (default: found on PATH or in WinGet's Links folder)
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = process.env.DEMO_BASE_URL ?? 'http://localhost:3100';
const THEME = process.env.DEMO_THEME === 'dark' ? 'dark' : 'light';
const HD = process.env.DEMO_SIZE !== '720';
const CAPTIONS = process.env.DEMO_CAPTIONS !== 'off' && !process.argv.includes('--clean');
const OUT_DIR = 'demo';
const NAME = CAPTIONS ? 'jobflow-demo' : 'jobflow-demo-clean';
const out = (ext) => path.join(OUT_DIR, `${NAME}.${ext}`);

// Layout is always 1280x720 CSS px. For 1080p the page is zoomed 1.5x into a 1920x1080 viewport,
// so text renders sharp instead of being upscaled (Playwright records at viewport size).
const ZOOM = HD ? 1.5 : 1;
const VIEWPORT = HD ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };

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

/* ---------- Things injected into the page ---------- */

function setDemoMode([theme]) {
  localStorage.setItem('jobflow:demo-mode', '1');
  localStorage.setItem('jobflow:theme', theme);
}

/** Zooms the page, hides the Next.js dev badge, and draws the cursor dot and caption bar. */
function stagePage([zoom, captions]) {
  const css = `
    body{zoom:${zoom}}
    nextjs-portal{display:none!important}
    #demo-cursor{position:fixed;left:0;top:0;width:${22 * zoom}px;height:${22 * zoom}px;margin:${-11 * zoom}px 0 0 ${-11 * zoom}px;
      border-radius:50%;background:rgba(234,88,12,.35);border:${2 * zoom}px solid rgba(234,88,12,.9);
      pointer-events:none;z-index:2147483647;transition:transform 120ms ease;transform:translate(-200px,-200px)}
    #demo-caption{position:fixed;left:50%;bottom:${28 * zoom}px;transform:translateX(-50%);width:max-content;max-width:86vw;
      padding:${10 * zoom}px ${20 * zoom}px;border-radius:${10 * zoom}px;background:rgba(17,17,17,.86);color:#fff;
      font:600 ${21 * zoom}px/1.35 Inter,ui-sans-serif,system-ui,sans-serif;text-align:center;letter-spacing:.005em;
      box-shadow:0 ${6 * zoom}px ${24 * zoom}px rgba(0,0,0,.25);pointer-events:none;z-index:2147483646;
      opacity:0;transition:opacity 220ms ease}
    #demo-caption.on{opacity:1}`;
  const build = () => {
    const root = document.documentElement;
    const style = document.createElement('style');
    style.textContent = css;
    (document.head ?? root).appendChild(style);

    const dot = document.createElement('div');
    dot.id = 'demo-cursor';
    root.appendChild(dot);
    let x = -200, y = -200;
    const place = (scale = 1) => (dot.style.transform = `translate(${x}px,${y}px) scale(${scale})`);
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; place(); }, true);
    addEventListener('mousedown', () => place(0.7), true);
    addEventListener('mouseup', () => place(), true);

    if (!captions) return;
    const bar = document.createElement('div');
    bar.id = 'demo-caption';
    root.appendChild(bar);
    window.__demoCaption = (text) => {
      sessionStorage.setItem('demo-caption', text);
      bar.classList.remove('on');
      setTimeout(() => {
        bar.textContent = text;
        if (text) bar.classList.add('on');
      }, bar.textContent ? 180 : 0);
    };
    const current = sessionStorage.getItem('demo-caption');
    if (current) {
      bar.textContent = current;
      bar.classList.add('on');
    }
  };
  if (document.documentElement) build();
  else addEventListener('DOMContentLoaded', build);
}

/* ---------- Helpers ---------- */

const pause = (page, ms) => page.waitForTimeout(ms);

/** Glides the cursor to the element's centre, then clicks it. */
async function glideClick(page, locator, { steps = 25, after = 400 } = {}) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element is not visible');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
  await pause(page, 220);
  await locator.click();
  await pause(page, after);
}

async function glideTo(page, locator, steps = 25) {
  const box = await locator.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Smooth window scroll so viewers can follow. */
async function smoothScroll(page, top, ms = 1000) {
  await page.evaluate(([to, duration, easeSrc]) => new Promise((done) => {
    const easeFn = new Function(`return ${easeSrc}`)();
    const from = scrollY, start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      scrollTo(0, from + (to - from) * easeFn(t));
      if (t < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }), [top, ms, ease.toString()]);
}

async function scrollToElement(page, locator, offset = 80, ms = 1000) {
  const top = await locator.evaluate((el, off) => el.getBoundingClientRect().top + scrollY - off, offset);
  await smoothScroll(page, Math.max(0, top), ms);
}

async function scrollBoard(page, fraction, ms) {
  await page.getByTestId('board').evaluate((el, [f, duration, easeSrc]) => new Promise((done) => {
    const easeFn = new Function(`return ${easeSrc}`)();
    el.style.scrollSnapType = 'none';
    const from = el.scrollLeft, to = (el.scrollWidth - el.clientWidth) * f, start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      el.scrollLeft = from + (to - from) * easeFn(t);
      if (t < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }), [fraction, ms, ease.toString()]);
}

const srtTime = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

function findFfmpeg() {
  const candidates = [process.env.FFMPEG, 'ffmpeg', process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')];
  for (const c of candidates.filter(Boolean)) {
    if (c !== 'ffmpeg' && !existsSync(c)) continue;
    if (spawnSync(c, ['-version'], { stdio: 'ignore' }).status === 0) return c;
  }
  return null;
}

/* ---------- Recording ---------- */

const browser = await chromium.launch();
try {
  // 1. Off camera: let the dev server compile every page and the parser route first, so the
  //    video has no long loading screens. Uses its own throwaway browser profile.
  const prep = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await prep.addInitScript(setDemoMode, [THEME]);
  const prepPage = await prep.newPage();
  for (const route of ['/', '/board', '/jobs/sample-5', '/sync']) {
    await prepPage.goto(BASE + route);
    await prepPage.waitForLoadState('networkidle');
  }
  await prepPage.evaluate(async (email) => {
    await fetch('/api/parse-email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(email) });
  }, SAMPLE_EMAIL);
  await prep.close();

  // 2. On camera, starting from the untouched sample data.
  await mkdir(OUT_DIR, { recursive: true });
  const context = await browser.newContext({ viewport: VIEWPORT, recordVideo: { dir: OUT_DIR, size: VIEWPORT } });
  await context.addInitScript(setDemoMode, [THEME]);
  await context.addInitScript(stagePage, [ZOOM, CAPTIONS]);
  const t0 = Date.now(); // the video starts with the page
  const page = await context.newPage();
  const nav = (name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });
  const W = VIEWPORT.width, H = VIEWPORT.height;

  // Each caption stays up long enough to read: about 0.28 s a word, at least 3.4 s.
  const readingTime = (text) => Math.max(3.4, 0.28 * text.split(/\s+/).length + 0.9);
  const cues = [];
  const caption = async (text) => {
    const prev = cues.at(-1);
    if (prev) {
      const shown = (Date.now() - t0) / 1000 - prev.start;
      const left = readingTime(prev.text) - shown;
      if (left > 0) await pause(page, left * 1000);
    }
    const now = (Date.now() - t0) / 1000;
    if (cues.length && cues.at(-1).end == null) cues.at(-1).end = now;
    cues.push({ start: now, end: null, text });
    if (CAPTIONS) await page.evaluate((t) => window.__demoCaption?.(t), text);
  };

  // Dashboard.
  await page.goto(`${BASE}/`);
  await page.getByText('Top Priority Roles').first().waitFor();
  await page.mouse.move(W * 0.5, H * 0.45);
  await caption('JobFlow: a job application tracker that updates itself from your inbox');
  await pause(page, 1500);
  await glideTo(page, page.getByText('Average Match Score').first(), 25);
  await pause(page, 2000);

  // Board, before any email arrives. Harbour Logistics is still "To Apply".
  await glideClick(page, nav('Board'), { after: 0 });
  await page.getByTestId('board').waitFor();
  await caption('Every application on one Kanban board, each with a match score');
  await pause(page, 700);
  const harbour = () => page.getByTestId('job-card').filter({ hasText: 'Harbour Logistics' });
  await glideTo(page, harbour());
  await pause(page, 1300);
  await scrollBoard(page, 0.55, 1800);
  await pause(page, 400);
  await scrollBoard(page, 0, 900);
  await pause(page, 300);

  // Sync Center: the inbox and the sync.
  await glideClick(page, nav('Sync'), { after: 0 });
  await page.getByRole('button', { name: 'Simulate email sync' }).waitFor();
  await caption('Gmail Auto-Sync reads recruiting emails (read-only) every morning at 9:00');
  await pause(page, 1500);
  await glideClick(page, page.getByText('See the demo inbox'), { after: 300 });
  await caption('In this demo, 5 sample emails stand in for a real Gmail inbox');
  await pause(page, 2600);

  await glideClick(page, page.getByRole('button', { name: 'Simulate email sync' }), { after: 0 });
  await caption('Each email is parsed (by Gemini when signed in) and matched to a tracked job');
  const result = page.getByTestId('sync-result');
  await result.waitFor({ timeout: 30_000 });
  await page.getByText('See the demo inbox').click(); // fold the inbox so the result is in view
  await scrollToElement(page, page.getByRole('heading', { name: 'Simulate email sync' }), 80 * ZOOM, 700);
  await pause(page, 1200);
  await caption('4 applications updated automatically, 1 unknown company sent to review');
  for (const company of ['Harbour Logistics', 'Cobalt Health', 'Pixelforge Studios', 'Brightpath Fintech']) {
    await glideTo(page, result.getByRole('link', { name: company }), 14);
    await pause(page, 450);
  }
  await pause(page, 900);

  // Board again: the cards moved by themselves.
  await glideClick(page, nav('Board'), { after: 0 });
  await page.getByTestId('board').waitFor();
  await caption('Cards move to the right column on their own: no manual updates');
  await pause(page, 500);
  await glideTo(page, page.getByTestId('column-Applied').getByTestId('job-card').filter({ hasText: 'Harbour Logistics' }));
  await pause(page, 1000);
  const cobalt = page.getByTestId('column-Assessment').getByTestId('job-card').filter({ hasText: 'Cobalt Health' });
  await glideTo(page, cobalt);
  await pause(page, 1200);

  // A job's timeline.
  await glideClick(page, cobalt.getByRole('link').first(), { after: 0 });
  await page.getByTestId('activity-log').waitFor();
  await caption('Every change is logged with its email, and deadlines become to-dos');
  await pause(page, 1600);
  await scrollToElement(page, page.getByTestId('activity-log'), 130 * ZOOM, 900);
  await pause(page, 1800);

  // Daily Digest.
  await glideClick(page, nav('Dashboard'), { after: 0 });
  const digest = page.getByTestId('daily-digest');
  await digest.waitFor();
  await caption('The Daily Digest shows what changed and what needs action today');
  await scrollToElement(page, digest, 70 * ZOOM, 800);
  await glideTo(page, digest.getByText('Complete the assessment').first());
  await pause(page, 1400);
  await glideTo(page, digest.getByText('Application was not successful').first());
  await pause(page, 1400);

  // Parse a pasted email: an "unfortunately" disclaimer still reads as Applied.
  await glideClick(page, nav('Sync'), { after: 0 });
  const pasteForm = page.getByRole('region', { name: 'Parse a pasted email' });
  await pasteForm.waitFor();
  await caption('Paste any recruiting email to see how it is read');
  await scrollToElement(page, page.getByRole('heading', { name: 'Parse a pasted email' }), 80 * ZOOM, 800);
  await glideClick(page, pasteForm.getByLabel('From'), { steps: 18, after: 80 });
  await pasteForm.getByLabel('From').fill(SAMPLE_EMAIL.from);
  await glideClick(page, pasteForm.getByLabel('Subject'), { steps: 18, after: 80 });
  await pasteForm.getByLabel('Subject').fill(SAMPLE_EMAIL.subject);
  await glideClick(page, pasteForm.getByLabel('Email body'), { steps: 18, after: 100 });
  await pasteForm.getByLabel('Email body').fill(SAMPLE_EMAIL.body);
  await pause(page, 1000);
  await glideClick(page, pasteForm.getByRole('button', { name: 'Parse email' }), { steps: 18, after: 0 });
  const preview = page.getByTestId('parse-preview');
  await preview.waitFor();
  await scrollToElement(page, preview, 150 * ZOOM, 700);
  await caption('A polite "unfortunately..." disclaimer is still read as Applied, not Rejected');
  await glideTo(page, preview.getByText('Applied').first(), 18);
  await pause(page, 1500);
  await glideTo(page, preview.getByText('Konica Minolta').first(), 14);
  await pause(page, 1500);

  // Pending review: batch add.
  await glideClick(page, preview.getByRole('button', { name: 'Add to Pending review' }), { steps: 18, after: 500 });
  await scrollToElement(page, page.getByRole('heading', { name: /Pending review/ }), 80 * ZOOM, 800);
  await caption('Unmatched emails wait in Pending review: add them as jobs in one click');
  await pause(page, 600);
  await glideClick(page, page.getByTestId('pending-batch-bar').getByText('Select all'), { after: 700 });
  await glideClick(page, page.getByRole('button', { name: /Add selected as new jobs/ }), { after: 1600 });

  // End.
  await glideClick(page, nav('Dashboard'), { after: 0 });
  await page.getByText('Top Priority Roles').first().waitFor();
  await caption('Built with Next.js, TypeScript, Firebase, Gmail API, Gemini and Playwright');
  await page.mouse.move(W * 0.92, H * 0.55, { steps: 20 });
  await pause(page, readingTime(cues.at(-1).text) * 1000);

  const video = page.video();
  cues.at(-1).end = (Date.now() - t0) / 1000;
  await context.close(); // finishes writing the video

  // 3. Files: .webm -> .mp4 (when ffmpeg is available) and the .srt captions.
  await rm(out('webm'), { force: true });
  await rename(await video.path(), out('webm'));
  await writeFile(out('srt'), cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n'));
  const ffmpeg = findFfmpeg();
  let saved = out('webm');
  if (ffmpeg) {
    const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', out('webm'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out('mp4')], { stdio: 'inherit' });
    if (r.status === 0) {
      await rm(out('webm'));
      saved = out('mp4');
    }
  } else {
    console.log('ffmpeg not found: kept the .webm. Install it (winget install Gyan.FFmpeg) to get an MP4.');
  }
  console.log(`Saved ${saved} and ${out('srt')} (${VIEWPORT.width}x${VIEWPORT.height}, ${cues.at(-1).end.toFixed(1)} s, ${cues.length} captions${CAPTIONS ? ' burned in' : ''})`);
} finally {
  await browser.close();
}
