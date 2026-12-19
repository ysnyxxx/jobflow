import { expect, test } from '@playwright/test';
import { emailIdFor, matchJob, runAutoTrack, shouldChangeStatus } from '../../src/lib/autoTrackService';
import { findDeadline, parseEmailWithRules } from '../../src/lib/emailParser';
import { createMockEmails } from '../../src/lib/mockEmails';
import { createSampleJobs } from '../../src/lib/mockData';
import { extractBody, type GmailEmail } from '../../src/lib/server/gmail';
import { planInboxSync, type Parse } from '../../src/lib/server/gmailSync';

/*
 * Unit tests for the Auto-Track parser and matcher. They import the library code directly and
 * need no browser, so they run once in the "unit" project.
 */

const NOW = new Date('2026-12-20T03:00:00Z');

test.describe('rule-based email parser', () => {
  test('detects each event type', () => {
    const cases: [string, string, string | null][] = [
      ['Application received', 'We have received your application for the Data Analyst position.', 'Applied'],
      ['Next step', 'Please complete the HackerRank coding test within 5 days.', 'Assessment'],
      ['Let us talk', 'We would like to invite you to an interview next week.', 'Interview'],
      ['Good news', 'We are delighted to extend an offer for the role.', 'Offer'],
      ['Update', 'Unfortunately, we have decided to move forward with other candidates.', 'Rejected'],
      ['Update', 'The role is on hold due to a hiring freeze.', 'On Hold'],
      ['Your receipt', 'Thanks for your order #1234. It ships tomorrow.', null],
    ];
    for (const [subject, body, event] of cases) {
      expect(parseEmailWithRules({ subject, body, from: '' }, NOW).event, `${subject}: ${body}`).toBe(event);
    }
  });

  test('rejection wins over "thank you for applying"', () => {
    const r = parseEmailWithRules({ subject: 'Your application', body: 'Thank you for applying. Unfortunately we will not be moving forward.', from: '' }, NOW);
    expect(r.event).toBe('Rejected');
    expect(r.actionRequired).toBeNull();
  });

  test('marks unrelated email as not job related', () => {
    const r = parseEmailWithRules({ subject: 'Weekend sale', body: '50% off all shoes this weekend.', from: 'Shop <deals@shop.example>' }, NOW);
    expect(r.isJobRelated).toBe(false);
  });

  test('extracts company, role, Req ID and deadline', () => {
    const r = parseEmailWithRules(
      {
        from: 'Acme Robotics Recruiting <jobs@acme.example>',
        subject: 'Online assessment for Junior QA Engineer',
        body: 'Thanks for applying for the Junior QA Engineer position (Req ID: AR-QA-12). Please complete the assessment by December 28, 2026.',
      },
      NOW,
    );
    expect(r).toMatchObject({ company: 'Acme Robotics', role: 'Junior QA Engineer', reqId: 'AR-QA-12', event: 'Assessment', actionDeadline: '2026-12-28' });
    expect(r.actionRequired).toContain('Complete the assessment');
  });

  test('finds deadlines in several formats', () => {
    expect(findDeadline('due 2027-01-05', NOW)).toBe('2027-01-05');
    expect(findDeadline('by Dec 24', NOW)).toBe('2026-12-24');
    expect(findDeadline('by 3rd January', NOW)).toBe('2027-01-03'); // next occurrence
    expect(findDeadline('within 5 days', NOW)).toBe('2026-12-25');
    expect(findDeadline('no date here', NOW)).toBeNull();
  });
});

test.describe('status progression', () => {
  test('moves forward but never backwards', () => {
    expect(shouldChangeStatus('Applied', 'Assessment')).toBe(true);
    expect(shouldChangeStatus('Interview', 'Applied')).toBe(false);
    expect(shouldChangeStatus('Interview', 'Rejected')).toBe(true);
    expect(shouldChangeStatus('Rejected', 'Interview')).toBe(false);
    expect(shouldChangeStatus('On Hold', 'Interview')).toBe(true);
    expect(shouldChangeStatus('Offer', 'On Hold')).toBe(false);
  });
});

test.describe('matching and batch sync', () => {
  const jobs = createSampleJobs(NOW.getTime());

  test('matches by Req ID, then company + role, then company alone', () => {
    const byReq = matchJob(jobs, { ...blank(), reqId: 'ch-qaa-09' }, { subject: '', from: '', body: '' });
    expect(byReq).toMatchObject({ by: 'reqId', job: { company: 'Cobalt Health' } });

    const byRole = matchJob(jobs, { ...blank(), company: 'Skyport Systems Pte Ltd', role: 'Backend Engineer (Graduate)' }, { subject: '', from: '', body: '' });
    expect(byRole).toMatchObject({ by: 'company+role', job: { role: 'Graduate Backend Engineer' } });

    const byCompany = matchJob(jobs, { ...blank(), company: 'Quantix' }, { subject: '', from: '', body: '' });
    expect(byCompany).toMatchObject({ by: 'company', job: { company: 'Quantix Analytics' } });

    expect(matchJob(jobs, { ...blank(), company: 'Unknown Corp', role: 'Engineer' }, { subject: '', from: '', body: '' })).toBeNull();
  });

  test('the demo inbox updates four jobs and queues one suggestion', () => {
    const items = createMockEmails(NOW.getTime()).map((email) => ({ email, parsed: parseEmailWithRules(email, NOW), parser: 'rules' as const }));
    const result = runAutoTrack(jobs, [], items, NOW.toISOString());
    expect(result.counts).toMatchObject({ updated: 4, statusChanges: 4, pending: 1, ignored: 0 });

    const status = Object.fromEntries(result.changedJobs.map((j) => [j.company, j.status]));
    expect(status).toEqual({
      'Harbour Logistics': 'Applied',
      'Cobalt Health': 'Assessment',
      'Pixelforge Studios': 'Interview',
      'Brightpath Fintech': 'Rejected',
    });
    const cobalt = result.changedJobs.find((j) => j.company === 'Cobalt Health')!;
    // The demo email states a date 5 days ahead in the local time zone.
    const due = new Date(NOW.getTime() + 5 * 24 * 60 * 60 * 1000);
    expect(cobalt.actionDeadline).toBe(`${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`);
    expect(cobalt.activityLog?.at(-1)).toMatchObject({ source: 'email_ai', fromStatus: 'Applied', toStatus: 'Assessment' });
    expect(result.newPending[0].parsed).toMatchObject({ company: 'Vertex Robotics', role: 'Junior Robotics Software Engineer', event: 'Applied' });

    // Running the same inbox again changes nothing.
    const merged = jobs.map((j) => result.changedJobs.find((c) => c.id === j.id) ?? j);
    const again = runAutoTrack(merged, result.newPending, items, NOW.toISOString());
    expect(again.counts).toMatchObject({ updated: 0, pending: 0, duplicates: 5 });
  });

  test('email ids are stable', () => {
    const e = { subject: 'a', from: 'b', body: 'c' };
    expect(emailIdFor(e)).toBe(emailIdFor({ ...e }));
    expect(emailIdFor(e)).not.toBe(emailIdFor({ ...e, body: 'd' }));
  });
});

function blank() {
  return { isJobRelated: true, company: null, role: null, reqId: null, event: null, actionRequired: null, actionDeadline: null, summary: '' };
}

test.describe('Gmail sync planning', () => {
  const jobs = createSampleJobs(NOW.getTime());
  const rules: Parse = async (email) => ({ parsed: parseEmailWithRules(email, NOW), parser: 'rules' });
  const inbox: GmailEmail[] = createMockEmails(NOW.getTime()).map((e, i) => ({
    messageId: `msg${i}`,
    subject: e.subject,
    from: e.from,
    body: e.body,
    receivedAt: null,
  }));

  test('skips processed message ids and counts the rest', async () => {
    const plan = await planInboxSync({ jobs, pending: [], emails: inbox, processedIds: new Set(['msg0']), parse: rules, now: NOW.toISOString() });
    expect(plan.counts).toEqual({ checked: 5, updated: 3, pendingAdded: 1, skipped: 1 });
    expect(plan.processed.map((p) => p.messageId)).toEqual(['msg1', 'msg2', 'msg3', 'msg4']);
    expect(plan.processed.find((p) => p.messageId === 'msg1')).toMatchObject({ outcome: 'updated', jobId: 'sample-5' });
    expect(plan.result.changedJobs.every((j) => j.activityLog?.at(-1)?.emailId?.startsWith('gmail-'))).toBe(true);
  });

  test('a second run with everything processed changes nothing', async () => {
    const all = new Set(inbox.map((e) => e.messageId));
    const plan = await planInboxSync({ jobs, pending: [], emails: inbox, processedIds: all, parse: rules });
    expect(plan.counts).toEqual({ checked: 5, updated: 0, pendingAdded: 0, skipped: 5 });
    expect(plan.processed).toEqual([]);
  });

  test('extracts plain text from HTML-only emails', () => {
    const html = Buffer.from('<div><p>Hello&nbsp;there</p><style>p{}</style><p>Interview on <b>Monday</b></p></div>').toString('base64url');
    expect(extractBody({ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: html } }] })).toBe('Hello there\nInterview on Monday');
  });
});
