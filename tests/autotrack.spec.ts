import { expect, test, type Page } from '@playwright/test';

/*
 * Auto-Track E2E flows. They run in local demo mode (rule-based parser), in light and dark
 * themes on desktop and mobile (see playwright.config.ts).
 */

async function openSyncCenter(page: Page) {
  await page.goto('/sync');
  await expect(page.getByRole('heading', { name: 'Sync Center', level: 1 })).toBeVisible();
  await expect(page.getByTestId('parser-mode')).toHaveText(/Demo · Rule-based parser/);
}

async function simulateSync(page: Page) {
  await openSyncCenter(page);
  await page.getByRole('button', { name: 'Simulate email sync' }).click();
  await expect(page.getByTestId('sync-summary')).toHaveText('4 updated, 1 new suggestion');
}

async function waitForBoard(page: Page) {
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  await expect(page.getByTestId('board')).toBeVisible();
}

test.describe('Auto-Track', () => {
  test('simulated email sync moves jobs and fills the Daily Digest', async ({ page }, testInfo) => {
    await simulateSync(page);
    // Gmail Auto-Sync is clearly unavailable in demo mode.
    await expect(page.getByTestId('gmail-card')).toContainText('Not available in demo mode');
    await expect(page.getByTestId('sheets-card')).toContainText('Not available in demo mode');

    // The theme matches the project's color scheme (System preference).
    const dark = testInfo.project.use.colorScheme === 'dark';
    await expect(page.locator('html')).toHaveClass(dark ? /\bdark\b/ : /^(?!.*\bdark\b)/);

    await page.goto('/board');
    await waitForBoard(page);
    const inColumn = (status: string, company: string) => page.getByTestId(`column-${status}`).getByTestId('job-card').filter({ hasText: company });
    await expect(inColumn('Applied', 'Harbour Logistics')).toBeVisible();
    await expect(inColumn('Assessment', 'Cobalt Health')).toBeVisible();
    await expect(inColumn('Interview', 'Pixelforge Studios')).toBeVisible();
    await expect(inColumn('Rejected', 'Brightpath Fintech')).toBeVisible();

    await page.goto('/');
    const digest = page.getByTestId('daily-digest');
    await expect(digest).toBeVisible();
    const actions = digest.getByRole('list', { name: 'Action required' });
    await expect(actions.getByRole('listitem').filter({ hasText: 'Cobalt Health' })).toContainText('Complete the assessment');
    await expect(actions.getByRole('listitem').filter({ hasText: 'Cobalt Health' })).toContainText('Due in 5 days');
    const recent = digest.getByRole('list', { name: 'Auto-updated applications' });
    await expect(recent.getByRole('listitem')).toHaveCount(4);
    await expect(recent.getByRole('listitem').filter({ hasText: 'Brightpath Fintech' })).toContainText('Application was not successful');
    await expect(digest.getByRole('link', { name: /1 email waiting for review/ })).toBeVisible();

    // Marking the action done removes it from the list.
    await actions.getByRole('button', { name: /Mark done: .*Cobalt Health/ }).click();
    await expect(actions.getByRole('listitem').filter({ hasText: 'Cobalt Health' })).toHaveCount(0);

    // A second run finds nothing new.
    await openSyncCenter(page);
    await page.getByRole('button', { name: 'Simulate email sync' }).click();
    await expect(page.getByTestId('sync-summary')).toHaveText('0 updated, 0 new suggestions, 5 already synced');
  });

  test('an updated job shows the email in its activity log, and pending emails can become jobs', async ({ page }) => {
    await simulateSync(page);

    await page.goto('/jobs/sample-5'); // Cobalt Health
    await expect(page.getByRole('heading', { name: 'QA Automation Engineer', level: 1 })).toBeVisible();
    const log = page.getByTestId('activity-log');
    const entry = log.getByRole('listitem').filter({ hasText: 'Received online assessment invite' });
    await expect(entry).toBeVisible();
    await expect(entry).toContainText('Next step: Online assessment for QA Automation Engineer');
    await expect(entry).toContainText(/Status changed from\s*Applied\s*to\s*Assessment/);
    await expect(page.getByRole('region', { name: 'Edit application' }).getByRole('combobox', { name: /^Status/ })).toHaveValue('Assessment');

    // The unmatched email waits in Pending review and survives a reload.
    await openSyncCenter(page);
    const item = page.getByTestId('pending-item').filter({ hasText: 'Vertex Robotics' });
    await expect(item).toContainText('Junior Robotics Software Engineer');
    await page.reload();
    await expect(item).toBeVisible();
    await item.getByRole('button', { name: 'Add as new job' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Added Junior Robotics Software Engineer at Vertex Robotics' })).toBeVisible();
    await expect(page.getByTestId('pending-item')).toHaveCount(0);

    await page.goto('/board');
    await waitForBoard(page);
    await expect(page.getByTestId('column-Applied').getByTestId('job-card').filter({ hasText: 'Vertex Robotics' })).toBeVisible();
  });

  test('pending review supports select all, batch add with de-duplication and batch dismiss', async ({ page }) => {
    await simulateSync(page); // queues Vertex Robotics

    // Queue two more unmatched emails: the same Vertex job again, and a new company.
    const paste = async (from: string, subject: string, body: string) => {
      const form = page.getByRole('region', { name: 'Parse a pasted email' });
      await form.getByLabel('From').fill(from);
      await form.getByLabel('Subject').fill(subject);
      await form.getByLabel('Email body').fill(body);
      await form.getByRole('button', { name: 'Parse email' }).click();
      await page.getByTestId('parse-preview').getByRole('button', { name: 'Add to Pending review' }).click();
      await expect(page.getByTestId('parse-preview')).toBeHidden();
    };
    await paste('Vertex Robotics Hiring Team <hiring@vertexrobotics.example>', 'Interview: Junior Robotics Software Engineer', 'We would like to invite you to an interview for the Junior Robotics Software Engineer position.');
    await paste('Orbit Labs Careers <jobs@orbitlabs.example>', 'Application received: QA Intern', 'Thank you for applying for the QA Intern position at Orbit Labs. We have received your application.');

    const items = page.getByTestId('pending-item');
    await expect(items).toHaveCount(3);
    const bar = page.getByTestId('pending-batch-bar');
    await expect(bar).toContainText('3 emails');

    // Select all, then add: one Vertex email is a duplicate of the other and stays for review.
    await bar.getByRole('checkbox', { name: 'Select all' }).check();
    await expect(bar).toContainText('3 of 3 selected');
    await bar.getByRole('button', { name: 'Add selected as new jobs (3)' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Added 2 jobs · Skipped 1 duplicate' })).toBeVisible();
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('Vertex Robotics');
    await expect(bar.getByRole('checkbox', { name: 'Select all' })).not.toBeChecked();

    // Batch dismiss the leftover duplicate.
    await items.first().getByRole('checkbox', { name: /^Select Vertex Robotics/ }).check();
    await bar.getByRole('button', { name: 'Dismiss selected' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Dismissed 1 suggestion.' })).toBeVisible();
    await expect(page.getByText('No emails waiting for review.')).toBeVisible();

    await page.goto('/board');
    await waitForBoard(page);
    for (const company of ['Vertex Robotics', 'Orbit Labs']) {
      await expect(page.getByTestId('column-Applied').getByTestId('job-card').filter({ hasText: company })).toHaveCount(1);
    }
  });

  test('a pasted email is previewed, then applied to the matching job', async ({ page }) => {
    await openSyncCenter(page);
    const form = page.getByRole('region', { name: 'Parse a pasted email' });
    await form.getByLabel('From').fill('Skyport Systems Careers <careers@skyport.example>');
    await form.getByLabel('Subject').fill('Your application for Graduate Backend Engineer (SS-BE-77)');
    await form.getByLabel('Email body').fill('Thank you for interviewing with us. Unfortunately, we have decided to move forward with other candidates.');
    await form.getByRole('button', { name: 'Parse email' }).click();

    const preview = page.getByTestId('parse-preview');
    await expect(preview).toContainText('Application was not successful');
    await expect(preview).toContainText('Rule-based');
    await expect(preview).toContainText('Matches Skyport Systems · Graduate Backend Engineer by Req ID');
    await expect(preview).toContainText(/Status will change:\s*Interview\s*Rejected/);

    await preview.getByRole('button', { name: 'Apply update' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Skyport Systems moved to Rejected.' })).toBeVisible();
    await expect(preview).toBeHidden();

    await page.goto('/jobs/sample-11');
    await expect(page.getByRole('heading', { name: 'Graduate Backend Engineer', level: 1 })).toBeVisible();
    await expect(page.getByTestId('activity-log').getByRole('listitem').filter({ hasText: 'Application was not successful' })).toBeVisible();
  });

  test('a status change made by an email can be undone, and a second sync does not repeat it', async ({ page }) => {
    await simulateSync(page);
    await page.goto('/');
    const digest = page.getByTestId('daily-digest');
    await digest.getByRole('button', { name: 'Undo: move Brightpath Fintech back to Applied' }).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Brightpath Fintech moved back to Applied.' })).toBeVisible();

    await page.goto('/jobs/sample-5'); // Cobalt Health
    const log = page.getByTestId('activity-log');
    await log.getByRole('button', { name: 'Undo: move back to Applied' }).click();
    await expect(log.getByRole('listitem').first()).toContainText('Undid the change to Assessment');
    await expect(log.getByRole('button', { name: /^Undo/ })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Edit application' }).getByRole('combobox', { name: /^Status/ })).toHaveValue('Applied');

    await openSyncCenter(page);
    await page.getByRole('button', { name: 'Simulate email sync' }).click();
    await expect(page.getByTestId('sync-summary')).toHaveText('0 updated, 0 new suggestions, 5 already synced');
    await page.goto('/board');
    await waitForBoard(page);
    for (const company of ['Brightpath Fintech', 'Cobalt Health']) {
      await expect(page.getByTestId('column-Applied').getByTestId('job-card').filter({ hasText: company })).toBeVisible();
    }
  });
});
