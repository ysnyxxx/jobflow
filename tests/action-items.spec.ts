import { expect, test } from '@playwright/test';

/* Buttons that open the test, form or booking page an email asks for. */

test('test links open from the digest, board and job page, and Done removes them', async ({ page }) => {
  await page.goto('/');
  const row = page.getByRole('list', { name: 'Action required' }).getByRole('listitem').filter({ hasText: 'Quantix Analytics' });
  const open = row.getByRole('link', { name: /^Open Assessment: Quantix/ });
  await expect(open).toHaveAttribute('href', 'https://example.com/assessments/demo');
  await expect(open).toHaveAttribute('target', '_blank');
  await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(row.getByRole('link', { name: /View in Gmail/ })).toHaveCount(0); // no Gmail in demo mode

  await page.goto('/board');
  await expect(page.getByTestId('job-card').filter({ hasText: 'Quantix' }).getByRole('link', { name: /Open Assessment/ })).toBeVisible();
  await page.goto('/jobs/sample-9');
  await expect(page.getByTestId('action-item')).toContainText('example.com');

  await page.goto('/');
  await row.getByRole('button', { name: /Mark done/ }).click();
  await expect(row).toHaveCount(0);
});

test('without a link, View in Gmail is still offered', async ({ page }) => {
  await page.goto('/board');
  await expect(page.getByTestId('board')).toBeVisible();
  await page.evaluate(() => {
    const key = 'jobflow:jobs:v1';
    const jobs = JSON.parse(localStorage.getItem(key)!);
    const job = jobs.find((j: { company: string }) => j.company === 'Nimbus Labs');
    job.actionItem = { type: 'interview_booking', url: null, deadline: '48 hours', summary: 'Pick a time', gmailUrl: 'https://mail.google.com/mail/u/0/#all/18c1f2ab' };
    localStorage.setItem(key, JSON.stringify(jobs));
  });
  await page.reload();
  const card = page.getByTestId('job-card').filter({ hasText: 'Nimbus Labs' });
  await expect(card.getByTestId('action-item')).toContainText('Time limit: 48 hours');
  await expect(card.getByRole('link', { name: /View in Gmail/ })).toHaveAttribute('href', 'https://mail.google.com/mail/u/0/#all/18c1f2ab');
  await expect(card.getByRole('link', { name: /Book Interview/ })).toHaveCount(0);
});
