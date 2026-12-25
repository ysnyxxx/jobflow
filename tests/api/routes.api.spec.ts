import { expect, test } from '@playwright/test';

/*
 * API route guards. The E2E server runs with the Gmail, Firebase Admin and Gemini secrets blanked
 * (playwright.config.ts), but each check still accepts "not configured" or "unauthorized" so it
 * also holds against a configured server. Success is never acceptable.
 */

test.describe('API routes reject unauthenticated access', () => {
  test('cron sync needs CRON_SECRET', async ({ request }) => {
    for (const path of ['/api/sync-emails', '/api/sync-sheets']) {
      const res = await request.get(path);
      expect([401, 503], path).toContain(res.status());
      expect((await res.json()).ok, path).toBe(false);

      const wrong = await request.get(path, { headers: { authorization: 'Bearer wrong-secret' } });
      expect([401, 503], path).toContain(wrong.status());
    }
  });

  test('manual sync, connect and disconnect need a signed-in, allowed user', async ({ request }) => {
    for (const path of ['/api/sync-emails', '/api/sync-sheets', '/api/gmail/connect', '/api/gmail/disconnect', '/api/calendar/connect', '/api/calendar/disconnect', '/api/calendar/sync']) {
      const res = await request.post(path, { headers: { authorization: 'Bearer not-a-real-token' } });
      expect([401, 503], path).toContain(res.status());
      const body = await res.json();
      if (res.status() === 503) expect(body.missing, path).toEqual(expect.arrayContaining([expect.any(String)]));
    }
  });

  test('status never answers without a valid token', async ({ request }) => {
    for (const path of ['/api/gmail/status', '/api/calendar/status', '/api/sync-sheets/status']) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(401);
      const fake = await request.get(path, { headers: { authorization: 'Bearer not-a-real-token' } });
      expect(fake.status(), path).toBe(401);
    }
  });

  test('callback without a valid state goes back to the Sync Center', async ({ request }) => {
    const res = await request.get('/api/gmail/callback?code=x&state=uid.nonce', { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    // expired = unknown state; server_error = Firestore unreachable (e.g. service account without access).
    expect(res.headers().location).toMatch(/\/sync\?gmail=(not_configured|expired|server_error)$/);
    const calendar = await request.get('/api/gmail/callback?code=x&state=uid.nonce.calendar', { maxRedirects: 0 });
    expect(calendar.headers().location).toMatch(/\/sync\?calendar=(not_configured|expired|server_error)$/);
  });

  test('parse-email falls back to the rule-based parser without sign-in', async ({ request }) => {
    const res = await request.post('/api/parse-email', {
      data: { from: 'Acme Careers <jobs@acme.example>', subject: 'Interview invitation', body: 'We would like to invite you to an interview.' },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.parser).toBe('rules');
    expect(body.result).toMatchObject({ isJobRelated: true, event: 'Interview', company: 'Acme' });
  });
});
