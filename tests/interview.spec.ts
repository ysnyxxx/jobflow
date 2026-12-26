import { expect, test } from '@playwright/test';

/* Interview details and the calendar link, in demo mode (no Calendar connection). */

test('interviews can be joined and added to Calendar from the dashboard, board and job page', async ({ page }) => {
  await page.goto('/');
  const row = page.getByRole('list', { name: 'Upcoming interviews' }).getByRole('listitem').filter({ hasText: 'Nimbus Labs' });
  await expect(row).toContainText('10:00–11:00');
  await expect(row.getByTestId('interview-details')).toContainText('Technical Interview · with Maya Tan');
  const add = row.getByRole('link', { name: /^Add to Calendar: Nimbus Labs/ });
  await expect(add).toHaveAttribute('href', /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=%5BInterview%5D\+Nimbus\+Labs.*ctz=Asia%2FKuala_Lumpur/);
  await expect(add).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(row.getByRole('link', { name: /^Join Meeting/ })).toHaveAttribute('href', 'https://example.com/meet/demo');
  await expect(row.getByRole('link', { name: /View in Gmail/ })).toHaveCount(0); // no Gmail in demo mode
  await expect(page.getByRole('button', { name: /Connect Calendar/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.goto('/board');
  await expect(page.getByTestId('job-card').filter({ hasText: 'Nimbus' }).getByRole('link', { name: /Add to Calendar/ })).toBeVisible();

  await page.goto('/jobs/sample-1');
  const section = page.getByRole('region', { name: 'Interview', exact: true });
  await expect(section.getByRole('link', { name: /Join Meeting/ })).toBeVisible();
  // A new time typed in the form reaches the calendar link.
  await page.getByLabel(/interview time/i).fill('15:15');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(section).toContainText('15:15–16:15');
  await expect(section.getByRole('link', { name: /Add to Calendar/ })).toHaveAttribute('href', /T151500%2F\d{8}T161500/);
});

test('a cancelled interview is not listed, and offers no calendar link', async ({ page }) => {
  await page.goto('/board');
  await expect(page.getByTestId('board')).toBeVisible();
  await page.evaluate(() => {
    const key = 'jobflow:jobs:v1';
    const jobs = JSON.parse(localStorage.getItem(key)!);
    const job = jobs.find((j: { company: string }) => j.company === 'Nimbus Labs');
    delete job.interviewAt;
    job.interviewEvent.status = 'cancelled';
    localStorage.setItem(key, JSON.stringify(jobs));
  });
  await page.goto('/jobs/sample-1');
  const section = page.getByRole('region', { name: 'Interview', exact: true });
  await expect(section).toContainText('Cancelled');
  await expect(section.getByRole('link')).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByTestId('daily-digest')).toBeVisible();
  await expect(page.getByTestId('upcoming-interviews').getByText('Nimbus Labs')).toHaveCount(0);
});

test('a browser with older demo data gets the current samples and keeps its own jobs', async ({ page }) => {
  await page.goto('/board');
  await expect(page.getByTestId('board')).toBeVisible();
  await page.evaluate(() => {
    const key = 'jobflow:jobs:v1';
    const jobs = JSON.parse(localStorage.getItem(key)!).filter((j: { id: string }) => j.id !== 'sample-2');
    for (const j of jobs) delete j.interviewEvent;
    jobs.push({ ...jobs[0], id: 'mine', company: 'My Own Company' });
    localStorage.setItem(key, JSON.stringify(jobs));
    localStorage.removeItem('jobflow:samples:v1'); // saved before samples had a version
  });
  await page.reload();
  await expect(page.getByTestId('job-card').filter({ hasText: 'Nimbus' }).getByRole('link', { name: /Add to Calendar/ })).toBeVisible();
  await expect(page.getByTestId('job-card').filter({ hasText: 'My Own Company' })).toBeVisible();
  await expect(page.getByTestId('job-card').filter({ hasText: 'Pixelforge' })).toHaveCount(0); // deleted stays deleted
  await page.goto('/sync');
  await expect(page.getByTestId('calendar-card')).toContainText('opens a pre-filled Google Calendar event');
});
