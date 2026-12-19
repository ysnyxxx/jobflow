import { expect, test, type Page } from '@playwright/test';

/** Waits until the app has loaded data (skeletons replaced by content). */
async function waitForBoard(page: Page) {
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  await expect(page.getByTestId('board')).toBeVisible();
}

test.describe('JobFlow core flows', () => {
  test('dashboard loads and displays KPI cards and the status chart', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();

    const cards = page.getByTestId('kpi-card');
    await expect(cards).toHaveCount(4);
    for (const label of ['Total Tracked', 'Applied / Active', 'Assessments & Interviews', 'Average Match Score']) {
      await expect(cards.filter({ hasText: label })).toBeVisible();
    }
    // Seeded demo data: 12 sample applications.
    await expect(cards.filter({ hasText: 'Total Tracked' })).toContainText('12');

    const chart = page.getByTestId('status-chart');
    await expect(chart).toBeVisible();
    await expect(chart.locator('.recharts-bar-rectangle').first()).toBeVisible();

    const topRoles = page.getByTestId('top-roles');
    await expect(topRoles.locator('tbody tr')).not.toHaveCount(0);
  });

  test('user adds a job, sees it on the board and it persists after reload', async ({ page }) => {
    const company = `E2E Corp ${Date.now()}`;
    const role = 'QA Automation Intern';

    await page.goto('/board');
    await waitForBoard(page);

    await page.getByRole('button', { name: 'Add job' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add job application' });
    await expect(dialog).toBeVisible();

    // Validation blocks an empty submit.
    await dialog.getByRole('button', { name: 'Add application' }).click();
    await expect(dialog.getByText('Company is required.')).toBeVisible();

    await dialog.getByLabel('Company').fill(company);
    await dialog.getByLabel('Role').fill(role);
    await dialog.getByLabel('Location').fill('Singapore');
    await dialog.getByLabel('Score (1–5)').fill('4.6');
    await dialog.getByLabel('Status').selectOption('Applied');
    await dialog.getByLabel('Req ID').fill('E2E-001');
    await dialog.getByRole('button', { name: 'Add application' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('toast').filter({ hasText: `Added ${role} at ${company}` })).toBeVisible();

    const appliedColumn = page.getByTestId('column-Applied');
    const card = appliedColumn.getByTestId('job-card').filter({ hasText: company });
    await expect(card).toBeVisible();
    await expect(card).toContainText(role);
    await expect(card).toContainText('4.6');

    await page.reload();
    await waitForBoard(page);
    await expect(page.getByTestId('column-Applied').getByTestId('job-card').filter({ hasText: company })).toBeVisible();

    // Search finds it by Req ID.
    await page.getByRole('searchbox', { name: /search/i }).fill('E2E-001');
    await expect(page.getByTestId('job-card')).toHaveCount(1);
  });

  test('user changes a job status and the change persists', async ({ page }) => {
    await page.goto('/board');
    await waitForBoard(page);

    // "Harbour Logistics" starts in "To Apply" in the sample data.
    const company = 'Harbour Logistics';
    const card = () => page.getByTestId('job-card').filter({ hasText: company });
    await expect(page.getByTestId('column-To Apply').getByTestId('job-card').filter({ hasText: company })).toBeVisible();

    await card().getByTestId('status-select').selectOption('Interview');

    await expect(page.getByTestId('column-Interview').getByTestId('job-card').filter({ hasText: company })).toBeVisible();
    await expect(page.getByTestId('column-To Apply').getByTestId('job-card').filter({ hasText: company })).toHaveCount(0);
    await expect(page.getByTestId('toast').filter({ hasText: `${company} moved to Interview` })).toBeVisible();

    await page.reload();
    await waitForBoard(page);
    await expect(page.getByTestId('column-Interview').getByTestId('job-card').filter({ hasText: company })).toBeVisible();
    await expect(card().getByTestId('status-select')).toHaveValue('Interview');

    // The detail page reflects the new status too.
    await card().getByRole('link', { name: /Full-Stack Developer/ }).click();
    // First server render of a dynamic route can be slow while the build warms up.
    await expect(page).toHaveURL(/\/jobs\/sample-4$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: /Full-Stack Developer/, level: 1 })).toBeVisible();
    // Scope to the edit form: the board's selects are labelled 'Status for …'.
    const form = page.getByRole('region', { name: 'Edit application' });
    await expect(form.getByRole('combobox', { name: /^Status/ })).toHaveValue('Interview');
  });
});
