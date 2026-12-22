import { expect, test } from '@playwright/test';

/* Follow-up reminders, email drafts and reply rates, on the demo sample data. */

test.describe('Follow-ups and reply rates', () => {
  test('interviews are pinned, and marking a follow-up removes the reminder', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('upcoming-interviews')).toContainText('Nimbus Labs');
    await expect(page.getByTestId('upcoming-interviews')).toContainText('In 2 days');

    const list = page.getByTestId('follow-ups').getByRole('listitem');
    await expect(list.first()).toContainText('Skyport Systems'); // after an interview comes first
    await expect(list.filter({ hasText: 'Brightpath Fintech' })).toContainText('Overdue: No reply 15 days after applying');

    await page.getByRole('button', { name: 'Mark followed up: Brightpath Fintech' }).click();
    await expect(list.filter({ hasText: 'Brightpath Fintech' })).toHaveCount(0);
    await page.reload();
    await expect(list.first()).toBeVisible();
    await expect(list.filter({ hasText: 'Brightpath Fintech' })).toHaveCount(0);
  });

  test('an email draft can be edited, switched and copied', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await page.getByTestId('follow-ups').getByRole('button', { name: 'Draft email to Brightpath Fintech' }).click();
    const dialog = page.getByRole('dialog', { name: 'Draft email' });
    await expect(dialog.getByLabel('Message')).toHaveValue(/Dear Brightpath Fintech Hiring Team/);
    await dialog.getByRole('button', { name: 'Copy message' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('any update on my application');
    await dialog.getByLabel('Type').selectOption('confirmInterview');
    await expect(dialog.getByRole('textbox', { name: 'Subject' })).toHaveValue(/^Interview confirmation/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('reply rates switch between role type and channel', async ({ page }) => {
    await page.goto('/');
    const rates = page.getByTestId('reply-rates');
    await expect(rates.getByRole('row', { name: /^QA/ })).toBeVisible();
    await rates.getByRole('button', { name: 'By channel' }).click();
    await expect(rates.getByRole('row', { name: /^LinkedIn/ })).toBeVisible();
    await expect(rates.getByRole('row', { name: /^All applications/ })).toBeVisible();
  });

  test('dates added in the form show on the dashboard', async ({ page }) => {
    await page.goto('/jobs/sample-5'); // Cobalt Health
    const day = new Date(Date.now() + 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
    await page.getByLabel('Status').selectOption('Interview');
    await page.getByLabel('Interview date').fill(day);
    await page.getByLabel('Interview time').fill('14:30');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByTestId('activity-log')).toContainText('Interview');
    await page.goto('/');
    await expect(page.getByTestId('upcoming-interviews').getByRole('listitem').filter({ hasText: 'Cobalt Health' })).toContainText('In 3 days');
  });
});
