import { expect, test } from '@playwright/test';
import { cleanCompany, cleanRole, normalizeJobFields } from '../../src/lib/jobFields';
import { cleanEmailText, htmlToText } from '../../src/lib/emailText';
import { readBatchAnswer, sanitizeParsed } from '../../src/lib/server/gemini';
import { emailIdFor, findDuplicateJob, jobInputFromSuggestion, matchJob, planBatchAdd, runAutoTrack, shouldChangeStatus } from '../../src/lib/autoTrackService';
import { isBrokenJob, mergeNotes, parseSheet, planSheetSync, sheetShouldChangeStatus } from '../../src/lib/sheetSync';
import { parseJobsCsv } from '../../src/lib/csv';
import { computeStats } from '../../src/components/StatCards';
import { compareScore } from '../../src/lib/status';
import { findDeadline, parseEmailWithRules } from '../../src/lib/emailParser';
import { createMockEmails } from '../../src/lib/mockEmails';
import { createSampleJobs } from '../../src/lib/mockData';
import type { SyncCounts } from '../../src/lib/syncCounts';
import type { JobApplication, PendingSuggestion } from '../../src/types/job';
import { extractBody, type GmailEmail } from '../../src/lib/server/gmail';
import { createGeminiParse, GEMINI_MIN_GAP_MS, inboxQueue, MAX_ATTEMPTS, parseInbox, planInboxSync, type Parse } from '../../src/lib/server/gmailSync';
import { prefilterEmail } from '../../src/lib/emailPrefilter';
import { mergeJobEdit } from '../../src/lib/mergeEdit';
import { domainNamesCompany, senderDomain } from '../../src/lib/emailDomain';
import { checkColumns, columnIssues } from '../../src/lib/sheetColumns';
import { undoableChange, undoStatusChange } from '../../src/lib/undoStatus';
import { fromUnknown, toFirestore } from '../../src/lib/jobCodec';
import { GeminiError } from '../../src/lib/server/gemini';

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

test.describe('confirmation vs rejection', () => {
  const event = (subject: string, body: string, from = '') => parseEmailWithRules({ subject, body, from }, NOW).event;

  test('a confirmation with a "may not be able to answer each one" disclaimer is Applied (TalentCloud.ai / Konica Minolta)', () => {
    const email = {
      from: 'Konica Minolta via TalentCloud.ai <no-reply@talentcloud.ai>',
      subject: '[286264] Application for the position of Odoo Developer (Junior)',
      body: [
        'Dear Applicant,',
        '',
        'Your application for the Odoo Developer (Junior) position has been successfully submitted to our hiring team.',
        'Please be informed that we have several applicants and unfortunately, may not be able to personally answer each one. Therefore, only qualified candidates will be notified.',
        '',
        'Thank you for your interest in Konica Minolta.',
      ].join('\n'),
    };
    const r = parseEmailWithRules(email, NOW);
    expect(r.event).toBe('Applied');
    expect(r.event).not.toBe('Rejected');
    expect(r).toMatchObject({ isJobRelated: true, company: 'Konica Minolta', role: 'Odoo Developer (Junior)', summary: 'Application received' });
  });

  test('other volume disclaimers do not turn a confirmation into a rejection or an interview', () => {
    expect(event('Thanks for applying', 'We have received your application. Due to the high volume of applications, only shortlisted candidates will be contacted for an interview.')).toBe('Applied');
    expect(event('Application received', 'Thank you for applying. If you do not hear from us within 2 weeks, please consider your application unsuccessful.')).toBe('Applied');
    expect(event('Application submitted', 'Your application was successfully submitted. Unfortunately, we cannot respond to every applicant individually.')).toBe('Applied');
  });

  test('real rejections stay Rejected', () => {
    expect(event('Your application', 'Thank you for applying. Unfortunately, we have decided not to move forward with your application.')).toBe('Rejected');
    expect(event('Update', 'After careful review, you were not selected for the next stage.')).toBe('Rejected');
    expect(event('Update', 'We are unable to offer you the position at this time.')).toBe('Rejected');
    expect(event('Update', 'We regret to inform you that your application was unsuccessful.')).toBe('Rejected');
    expect(event('Update', 'Your application has not been successful on this occasion.')).toBe('Rejected');
    // A rejection that also carries a volume line is still a rejection.
    expect(event('Update', 'Due to the high volume of applications we reply by email. Unfortunately, we will not be moving forward with your candidacy.')).toBe('Rejected');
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

  test('a company only listed under "jobs you might like" does not steal the match', () => {
    const board: JobApplication[] = [
      { ...jobs[0], id: 'a', company: 'Harbour Retail Bhd', role: 'Junior Software Developer', status: 'Applied' },
      { ...jobs[0], id: 'b', company: 'Northwind Capital', role: 'Junior Software Developer', status: 'To Apply' },
    ];
    const email = {
      from: 'noreply@jobstreet.com',
      subject: 'Your application was submitted',
      body: 'Your application for Junior Software Developer was successfully submitted to Harbour Retail Bhd.\n\nJobs you might like\nJunior Software Developer\nNorthwind Capital',
    };
    const parsed = { ...blank(), company: 'Harbour Retail Bhd', role: 'Junior Software Developer' };
    expect(matchJob(board, parsed, email)).toMatchObject({ by: 'company+role', job: { id: 'a' } });
    // A parsed company with no tracked job is not rescued by a company the email only mentions.
    expect(matchJob(board, { ...parsed, company: 'Brand New Sdn Bhd' }, email)).toBeNull();
    // With no parsed company, a company named in the email still counts.
    expect(matchJob(board.slice(1), { ...parsed, company: null }, email)).toMatchObject({ job: { id: 'b' } });
  });

  test('two equally close roles at one company go to review instead of a guess', () => {
    const board: JobApplication[] = [
      { ...jobs[0], id: 'r1', company: 'Signal Systems', role: 'Software Test Engineer (Fresh Graduate) (R100)', status: 'To Apply' },
      { ...jobs[0], id: 'r2', company: 'Signal Systems', role: 'Software Test Engineer (Fresh Graduate) (R200)', reqId: 'R200', status: 'Applied' },
    ];
    const email = { from: 'careers@signal.example', subject: 'Application received', body: 'Thank you for applying.' };
    expect(matchJob(board, { ...blank(), company: 'Signal Systems', role: 'Software Test Engineer (Fresh Graduate)' }, email)).toBeNull();
    // The Req ID still settles it.
    expect(matchJob(board, { ...blank(), company: 'Signal Systems', role: 'Software Test Engineer (Fresh Graduate)', reqId: 'R200' }, email)).toMatchObject({ job: { id: 'r2' } });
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
  const rules: Parse = async (emails) => ({
    outcomes: emails.map((e) => ({ kind: 'parsed', parsed: parseEmailWithRules(e, NOW), parser: 'rules' })),
    warning: null,
  });
  const inbox: GmailEmail[] = createMockEmails(NOW.getTime()).map((e, i) => ({
    messageId: `msg${i}`,
    subject: e.subject,
    from: e.from,
    body: e.body,
    receivedAt: null,
  }));

  const read = (emails: GmailEmail[], failed: string[] = []) => ({ emails, failed });
  /** Every scanned email must be in exactly one group. */
  const total = (c: SyncCounts) => c.updated + c.pendingAdded + c.known! + c.filtered! + c.ignored! + c.deferred! + c.failed!;

  test('every scanned email is accounted for', async () => {
    const alert: GmailEmail = { ...inbox[0], messageId: 'alert', from: 'LinkedIn <jobalerts-noreply@linkedin.com>', subject: '30+ new jobs for QA Engineer' };
    const parsed = await parseInbox(read([...inbox.slice(1), alert], ['unreadable']), rules);
    const plan = planInboxSync({ jobs, pending: [], inbox: parsed, processedIds: new Set(), known: 1, now: NOW.toISOString() });
    expect(plan.counts).toMatchObject({ checked: 7, updated: 3, pendingAdded: 1, known: 1, filtered: 1, ignored: 0, deferred: 0, failed: 1, rulesUsed: 4 });
    expect(total(plan.counts)).toBe(plan.counts.checked);
    expect(plan.counts.warning).toContain('Gmail');
    // The filtered email is recorded as handled; the unreadable one is not.
    expect(plan.processed.map((p) => p.messageId).sort()).toEqual(['alert', 'msg1', 'msg2', 'msg3', 'msg4']);
    expect(plan.processed.find((p) => p.messageId === 'msg1')).toMatchObject({ outcome: 'updated', jobId: 'sample-5' });
    expect(plan.result.changedJobs.every((j) => j.activityLog?.at(-1)?.emailId?.startsWith('gmail-'))).toBe(true);
  });

  test('emails another sync handled meanwhile are not applied twice', async () => {
    const parsed = await parseInbox(read(inbox), rules);
    const plan = planInboxSync({ jobs, pending: [], inbox: parsed, processedIds: new Set(inbox.map((e) => e.messageId)) });
    expect(plan.counts).toMatchObject({ checked: 5, updated: 0, pendingAdded: 0, known: 5 });
    expect(plan.processed).toEqual([]);
  });

  test('queued emails are read first, oldest first, even after they leave the search', () => {
    expect(inboxQueue(['old1', 'old2', 'b'], ['c', 'b', 'a'])).toEqual(['old1', 'old2', 'a', 'b', 'c']);
  });

  /** A fake clock: sleep() advances time instantly and records each wait. */
  const fakeTime = () => {
    // Start well after any earlier test's last call.
    let t = Date.now() + ++timeRuns * 10_000_000;
    const waits: number[] = [];
    return { clock: () => t, sleep: async (ms: number) => void (waits.push(ms), (t += ms)), waits };
  };
  let timeRuns = 0;
  const answer = async (emails: { subject: string; from: string; body: string }[]) => emails.map((e) => parseEmailWithRules(e, NOW));
  const kinds = (r: Awaited<ReturnType<Parse>>) => r.outcomes.map((o) => (o.kind === 'parsed' ? o.parser : o.kind));

  test('Gemini gets several emails per call, spaced under the free-tier limit', async () => {
    const time = fakeTime();
    const sizes: number[] = [];
    const parse = createGeminiParse({ ...time, batchSize: 2, configured: () => true, gemini: async (e) => (sizes.push(e.length), answer(e)) });
    expect(kinds(await parse(inbox))).toEqual(Array(5).fill('gemini'));
    expect(sizes).toEqual([2, 2, 1]);
    expect(time.waits).toEqual([GEMINI_MIN_GAP_MS, GEMINI_MIN_GAP_MS]);
  });

  test('a busy Gemini is retried with exponential backoff, or as long as Google asks', async () => {
    const time = fakeTime();
    let calls = 0;
    const parse = createGeminiParse({
      ...time,
      minGapMs: 0,
      configured: () => true,
      gemini: async (e) => {
        calls++;
        if (calls === 1) throw new GeminiError('overloaded', 503);
        if (calls === 2) throw new GeminiError('overloaded', 503);
        if (calls === 3) throw new GeminiError('rate limited', 429, 40_000);
        return answer(e);
      },
    });
    expect(kinds(await parse(inbox))).toEqual(Array(5).fill('gemini'));
    expect(time.waits).toEqual([2_000, 4_000, 40_000]);
  });

  test('when Gemini stays busy, that batch failed, the rest are queued, and nothing is marked handled', async () => {
    const time = fakeTime();
    let calls = 0;
    const parse = createGeminiParse({
      ...time,
      batchSize: 2,
      configured: () => true,
      gemini: async () => {
        calls++;
        throw new GeminiError('overloaded', 503);
      },
    });
    const parsed = await parseInbox(read(inbox), parse);
    expect(calls).toBe(MAX_ATTEMPTS);
    const plan = planInboxSync({ jobs, pending: [], inbox: parsed, processedIds: new Set(), now: NOW.toISOString() });
    expect(plan.counts).toMatchObject({ checked: 5, updated: 0, pendingAdded: 0, failed: 2, deferred: 3, rulesUsed: 0 });
    expect(plan.counts.warning).toContain('overloaded');
    expect(plan.processed).toEqual([]);
  });

  test('no call starts without enough time to finish', async () => {
    const time = fakeTime();
    const parse = createGeminiParse({ ...time, deadline: time.clock() + 5_000, configured: () => true, gemini: answer });
    expect(kinds(await parse(inbox))).toEqual(Array(5).fill('deferred'));
  });

  test('an unusable answer is retried in smaller batches; only the unreadable email uses rules', async () => {
    const time = fakeTime();
    const bad = inbox[2].subject;
    const parse = createGeminiParse({
      ...time,
      configured: () => true,
      gemini: async (e) => {
        if (e.some((x) => x.subject === bad)) throw new GeminiError('Gemini returned invalid JSON');
        return answer(e);
      },
    });
    const r = await parse(inbox);
    expect(kinds(r)).toEqual(['gemini', 'gemini', 'rules', 'gemini', 'gemini']);
    expect(r.warning).toContain('keyword rules');
  });

  test('batch answers are matched by index, never by position', () => {
    const one = (index: unknown, company: string) => ({ index, isJobRelated: true, company, summary: 'x' });
    const r = readBatchAnswer([one(3, 'Third Labs'), one(1, 'First Labs'), one(9, 'Nowhere'), one('2', 'Text index')], 3);
    expect(r.map((p) => p?.company ?? null)).toEqual(['First Labs', null, 'Third Labs']);
    // Two answers for one email are ambiguous, so it is asked again.
    expect(readBatchAnswer([one(1, 'A Labs'), one(1, 'B Labs')], 1)).toEqual([null]);
    expect(readBatchAnswer({ nope: true }, 2)).toEqual([null, null]);
  });

  test('a permanent Gemini failure uses rules and says so', async () => {
    for (const status of [402, 404, 400]) {
      let calls = 0;
      const parse = createGeminiParse({ ...fakeTime(), batchSize: 2, configured: () => true, gemini: async () => {
        calls++;
        throw new GeminiError('nope', status);
      } });
      const r = await parse(inbox);
      expect(kinds(r)).toEqual(Array(5).fill('rules'));
      expect(r.warning).toContain(`HTTP ${status}`);
      expect(calls).toBe(1);
    }
    const noKey = createGeminiParse({ ...fakeTime(), configured: () => false, gemini: async () => {
      throw new Error('must not be called');
    } });
    expect(await noKey(inbox)).toMatchObject({ warning: null, outcomes: Array(5).fill({ parser: 'rules' }) });
  });

  test('the pre-filter drops only obvious noise', () => {
    const drop: [string, string][] = [
      ['LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', 'Software Engineer: 12 opportunities'],
      ['Jobstreet <noreply@jobstreet.com>', '15 new jobs in Kuala Lumpur'],
      ['Jobstreet <noreply@jobstreet.com>', 'Recommended jobs for you'],
      ['FDM Careers <no-reply@fdm.example>', 'Reset your password'],
      ['Workday <no-reply@workday.example>', 'Your verification code is 123456'],
      ['Tech Weekly <newsletter@tech.example>', 'Hiring trends'],
    ];
    for (const [from, subject] of drop) expect(prefilterEmail({ from, subject }), subject).not.toBeNull();
    const keep: [string, string][] = [
      ['Jobstreet <noreply@jobstreet.com>', 'Your application was successfully submitted'],
      ['LinkedIn <jobs-noreply@linkedin.com>', 'Your application was sent to Boostorder'],
      ['Nimbus Labs <marketing@nimbus.example>', 'Interview invitation'],
      ['HR <hr@orbit.example>', 'QA Engineer - Orbit Labs'],
      ['HR <hr@orbit.example>', 'Unfortunately we will not be moving forward'],
      ['HackerRank <support@hackerrank.example>', 'Orbit Labs invited you to a coding test'],
    ];
    for (const [from, subject] of keep) expect(prefilterEmail({ from, subject }), subject).toBeNull();
    for (const e of createMockEmails(NOW.getTime())) expect(prefilterEmail(e), e.subject).toBeNull();
  });

  test('a Jobstreet activity digest is dropped, unless it contains a result', () => {
    const digest = { from: 'Jobstreet <noreply@e.jobstreet.com>', subject: 'Sam Lee, new activity in jobs you applied for' };
    const body = (status: string) => `There's been recent activity in jobs you applied for on Jobstreet.\nEach employer's recruitment process is different, so you might not always hear\nfrom them.\nQA Engineer\nOrbit Labs\nReviewing applications\nWeb Developer\nNimbus Labs\n${status}\nApplied on 21 Dec`;
    expect(prefilterEmail({ ...digest, body: body('Reviewing applications') })).toBe('digest');
    for (const status of ['Unlikely to progress', 'Not selected', 'Shortlisted', 'Invited to interview']) expect(prefilterEmail({ ...digest, body: body(status) }), status).toBeNull();
    // Single-job updates, and the same words from an employer, are still read.
    for (const subject of ['Application update for Web Developer at Nimbus Labs', 'Nimbus Labs has responded to your application for Web Developer', 'Nimbus Labs has viewed your application for Web Developer', 'Your application was successfully submitted']) {
      expect(prefilterEmail({ ...digest, subject, body: '' }), subject).toBeNull();
    }
    expect(prefilterEmail({ ...digest, from: 'HR <hr@orbit.example>', body: '' })).toBeNull();
  });

  test('the user\'s own replies are never read as a confirmation', () => {
    const reply = { subject: 'Re: Interview invitation', body: '31 December at 11:00 works for me.' };
    expect(prefilterEmail({ from: 'Sam Lee <Sam.Lee@gmail.com>', ...reply }, 'sam.lee@gmail.com')).toBe('own');
    expect(prefilterEmail({ from: 'sam.lee@gmail.com', ...reply }, 'sam.lee@gmail.com')).toBe('own');
    for (const from of ['HR <hr@orbit.example>', 'Sam Lee <recruiter@gmail.com>', '"sam.lee@gmail.com" <hr@orbit.example>']) {
      expect(prefilterEmail({ from, ...reply }, 'sam.lee@gmail.com'), from).toBeNull();
    }
    expect(prefilterEmail({ from: 'sam.lee@gmail.com', ...reply })).toBeNull();
  });

  test('Jobstreet reminders to finish an application are dropped', () => {
    const from = 'Jobstreet <noreply@e.jobstreet.com>';
    for (const subject of ['Orbit Labs is still accepting applications - don’t forget to submit yours.', 'Orbit Labs and 1 others are still accepting applications - don’t forget to submit yours.']) {
      expect(prefilterEmail({ from, subject })).toBe('reminder');
      expect(prefilterEmail({ from: 'HR <hr@orbit.example>', subject })).toBeNull();
    }
  });

  test('an edit from a stale tab keeps email updates saved in the meantime', () => {
    const entry = (id: string) => ({ id, source: 'manual' as const, event: 'x', summary: id, timestamp: NOW.toISOString() });
    const base: JobApplication = { ...jobs[0], status: 'Applied', notes: 'old', activityLog: [entry('a')] };
    const saved: JobApplication = { ...base, status: 'Interview', actionRequired: 'Pick a slot', activityLog: [entry('a'), entry('email')], updatedAt: '2026-12-20T01:00:00.000Z' };
    const edited: JobApplication = { ...base, notes: 'new', activityLog: [entry('a'), entry('mine')], updatedAt: '2026-12-20T02:00:00.000Z' };
    const merged = mergeJobEdit(base, edited, saved);
    expect(merged).toMatchObject({ status: 'Interview', actionRequired: 'Pick a slot', notes: 'new', updatedAt: edited.updatedAt });
    expect(merged.activityLog?.map((e) => e.id)).toEqual(['a', 'email', 'mine']);
    // A field the user did change wins, and clearing a field works.
    expect(mergeJobEdit(saved, { ...saved, status: 'On Hold', actionRequired: undefined }, saved)).toMatchObject({ status: 'On Hold', actionRequired: undefined });
  });

  test('extracts plain text from HTML-only emails', () => {
    const html = Buffer.from('<div><p>Hello&nbsp;there</p><style>p{}</style><p>Interview on <b>Monday</b></p></div>').toString('base64url');
    expect(extractBody({ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: html } }] })).toBe('Hello there\nInterview on Monday');
  });
});

test.describe('batch add from Pending review', () => {
  const jobs = createSampleJobs(NOW.getTime());
  const suggestion = (id: string, company: string, role: string, minutesAgo: number, reqId: string | null = null) => ({
    id,
    emailId: `email-${id}`,
    email: { subject: `About ${role}`, from: company },
    parsed: { ...blank(), company, role, reqId, event: 'Applied' as const, summary: 'Application received' },
    parser: 'rules' as const,
    createdAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
  });
  let n = 0;
  const build = (s: PendingSuggestion): JobApplication => ({ ...createSampleJobs(NOW.getTime())[0], id: `new-${++n}`, company: s.parsed.company ?? '', role: s.parsed.role ?? '', reqId: s.parsed.reqId ?? undefined });

  test('duplicates are the same Req ID or the same company with nearly the same role', () => {
    expect(findDuplicateJob(jobs, { company: 'Nimbus Labs Pte Ltd', role: 'Graduate Software Engineer' })?.id).toBe('sample-1');
    expect(findDuplicateJob(jobs, { company: 'Anything', role: 'Anything', reqId: 'pf-unity-07' })?.id).toBe('sample-2');
    // A different role at a tracked company is a new job.
    expect(findDuplicateJob(jobs, { company: 'Nimbus Labs', role: 'Data Analyst Intern' })).toBeNull();
  });

  test('adds new ones oldest first and skips duplicates of tracked jobs and of each other', () => {
    const plan = planBatchAdd(
      jobs,
      [
        suggestion('a', 'Vertex Robotics', 'Junior Robotics Software Engineer', 10),
        suggestion('b', 'Vertex Robotics', 'Junior Robotics Software Engineer', 5), // same job, newer email
        suggestion('c', 'Nimbus Labs', 'Graduate Software Engineer', 3), // already tracked
        suggestion('d', 'Orbit Labs', 'QA Intern', 1),
      ],
      build,
    );
    expect(plan.toAdd.map((a) => a.suggestion.id)).toEqual(['a', 'd']);
    expect(plan.duplicates.map((d) => [d.suggestion.id, d.existing.company])).toEqual([
      ['b', 'Vertex Robotics'],
      ['c', 'Nimbus Labs'],
    ]);
  });
});

test.describe('job boards: real employer and clean role', () => {
  const parse = (from: string, subject: string, body: string) => parseEmailWithRules({ from, subject, body }, NOW);

  test('Jobstreet: "Your application for <Role> was successfully submitted to <Company>"', () => {
    const r = parse(
      'Jobstreet Applications <noreply@jobstreet.com>',
      'Your application was successfully submitted',
      'Hi Esther,\n\nYour application for Junior Software Developer was successfully submitted to Boostorder.\n\nGood luck!\nJobstreet',
    );
    expect(r.company).toBe('Boostorder');
    expect(r.role).toBe('Junior Software Developer');
    expect(r.event).toBe('Applied');
  });

  test('a job board sender is never the company, even when the employer is not named', () => {
    const r = parse('Jobstreet Applications <noreply@jobstreet.com>', 'Application update', 'Your application for QA Intern has been received.');
    expect(r.company).toBeNull();
    expect(r.role).toBe('QA Intern');
    for (const name of ['Jobstreet Applications', 'LinkedIn', 'TalentCloud.ai', 'Workday', 'no-reply', 'Indeed Apply']) {
      expect(cleanCompany(name)).toBeNull();
    }
    expect(cleanCompany('Konica Minolta via TalentCloud.ai')).toBe('Konica Minolta');
  });

  test('roles lose trailing sentence fragments and leading prefixes', () => {
    expect(cleanRole('Software Engineer was successfully')).toBe('Software Engineer');
    expect(cleanRole('Junior Software Developer was')).toBe('Junior Software Developer');
    expect(cleanRole('Graduate Engineer has been received')).toBe('Graduate Engineer');
    expect(cleanRole('[286264] Application for the position of Odoo Developer (Junior)')).toBe('Odoo Developer (Junior)');
    expect(cleanRole('QA Engineer at Nimbus Labs')).toBe('QA Engineer');
    expect(cleanRole('Software Development Engineer in Test')).toBe('Software Development Engineer in Test');
  });

  test('"Company/Role" is split', () => {
    expect(normalizeJobFields({ company: 'Boostorder/Software Engineer - .NET', role: null })).toEqual({ company: 'Boostorder', role: 'Software Engineer - .NET' });
    expect(normalizeJobFields({ company: 'Boostorder', role: 'Boostorder/Software Engineer - .NET' })).toEqual({ company: 'Boostorder', role: 'Software Engineer - .NET' });
    // A slash inside a title is not a company.
    expect(normalizeJobFields({ company: 'Nimbus Labs', role: 'UI/UX Designer' })).toEqual({ company: 'Nimbus Labs', role: 'UI/UX Designer' });
  });

  test('Gemini output gets the same clean-up', () => {
    const r = sanitizeParsed({ isJobRelated: true, company: 'Jobstreet Applications', role: 'Software Engineer was successfully', event: 'Applied', summary: 'Applied' });
    expect(r.company).toBeNull();
    expect(r.role).toBe('Software Engineer');
    expect(sanitizeParsed({ isJobRelated: true, company: 'Boostorder/Software Engineer - .NET', role: null, summary: 'x' })).toMatchObject({
      company: 'Boostorder',
      role: 'Software Engineer - .NET',
    });
  });

  test('LinkedIn: title under the header, "<Company> · <Location>" below it', () => {
    const html = `<html><body><table><tr><td><a href="https://www.linkedin.com/comm/feed/?trk=eml-x&amp;midToken=AQ">LinkedIn</a></td></tr>
      <tr><td><h2>Your application was sent to Boostorder</h2></td></tr>
      <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4123?trackingId=abc%3D%3D&amp;refId=x">Software Engineer - .NET</a></td></tr>
      <tr><td>Boostorder &middot; Kuala Lumpur, Malaysia (On-site)</td></tr>
      <tr><td>Applied on December 18, 2026</td></tr>
      <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4123">View job</a></td></tr>
      <tr><td>This email was intended for Esther Ng (Software Engineer)</td></tr>
      <tr><td>&copy; 2026 LinkedIn Corporation, 1000 West Maude Avenue</td></tr></table></body></html>`;
    const body = cleanEmailText(htmlToText(html));
    expect(body).not.toContain('http');
    expect(body).not.toContain('intended for');
    const r = parse('LinkedIn <jobs-noreply@linkedin.com>', 'Esther, your application was sent to Boostorder', body);
    expect(r).toMatchObject({ company: 'Boostorder', role: 'Software Engineer - .NET', event: 'Applied' });
  });

  test('LinkedIn plain text and "You applied to <Role> at <Company>" subjects', () => {
    const plain = 'Your application was sent to Nimbus Labs\n\nGraduate Software Engineer\nNimbus Labs · Singapore (Hybrid)\nApplied on Dec 18\n\nView job: https://www.linkedin.com/comm/jobs/view/1?trk=x';
    expect(parse('LinkedIn <jobs-noreply@linkedin.com>', 'Your application was sent to Nimbus Labs', plain)).toMatchObject({
      company: 'Nimbus Labs',
      role: 'Graduate Software Engineer',
    });
    const r = parse('LinkedIn <jobs-noreply@linkedin.com>', 'You applied to QA Engineer at Orbit Labs', 'Thanks for applying.');
    expect(r).toMatchObject({ company: 'Orbit Labs', role: 'QA Engineer' });
  });
});

test.describe('unscored jobs', () => {
  test('a job added from an email has no score, not a made-up 3', () => {
    const s = { id: 'p', emailId: 'e', email: { subject: 's', from: 'f' }, parsed: { isJobRelated: true, company: 'Orbit Labs', role: 'QA Intern', reqId: null, event: 'Applied' as const, actionRequired: null, actionDeadline: null, summary: 'x' }, parser: 'rules' as const, createdAt: NOW.toISOString() };
    expect(jobInputFromSuggestion(s).score).toBeNull();
  });

  test('CSV import keeps the real score and leaves a blank one unscored', () => {
    const { rows } = parseJobsCsv('Company,Role,Location,Score,Current Status\nNimbus,QA Engineer,KL,4.4,Applied\nOrbit,Dev Intern,KL,,To Apply\n');
    expect(rows.map((r) => r.score)).toEqual([4.4, null]);
  });

  test('averages and sorting ignore unscored jobs', () => {
    const jobs = createSampleJobs(NOW.getTime()).slice(0, 3).map((j, i) => ({ ...j, score: [4, null, 2][i] }));
    expect(computeStats(jobs)).toMatchObject({ avg: 3, scored: 2 });
    expect([...jobs].sort(compareScore).map((j) => j.score)).toEqual([4, 2, null]);
  });
});

test.describe('Google Sheets sync', () => {
  const jobs = (): JobApplication[] => [
    { id: 'j1', company: 'Nimbus Labs', role: 'Graduate Software Engineer', location: 'Singapore', score: null, status: 'Interview', reqId: undefined, notes: 'Added by Auto-Track from "Interview".', updatedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'j2', company: 'Orbit Labs', role: 'QA Intern', location: 'KL', score: 3, status: 'Applied', updatedAt: '2026-12-01T00:00:00.000Z' },
  ];
  const grid = (...rows: string[][]) => [['Company', 'Role', 'Location', 'Score', 'Current Status', 'Notes', 'Job Link', 'Salary'], ...rows];

  test('adds new rows with the exact score, updates existing ones and never moves status backwards', () => {
    const plan = planSheetSync(
      jobs(),
      grid(
        ['Nimbus Labs Pte Ltd', 'Graduate Software Engineer', 'Singapore', '4.6', 'Applied', 'Referral from Amy', '', ''],
        ['Orbit Labs', 'QA Intern', '', '4.1', 'Assessment', '', 'https://orbit.example/jobs/1', ''],
        ['Vertex Robotics', 'Junior Robotics Software Engineer', 'Penang', '3.8', 'To Apply', 'Dream job', '', 'RM 5k'],
        ['', '', '', '', '', '', '', ''],
        ['Missing Role Co', '', '', '', '', '', '', ''],
      ),
      NOW.toISOString(),
    );
    expect(plan.counts).toEqual({ added: 1, updated: 2, unchanged: 0, skipped: 1 });
    expect(plan.unmapped).toEqual(['Salary']);

    const nimbus = plan.updated.find((j) => j.id === 'j1')!;
    expect(nimbus.score).toBe(4.6);
    expect(nimbus.status).toBe('Interview'); // Sheet says Applied, Gmail already moved it on
    expect(nimbus.notes).toBe('Referral from Amy\n\nAdded by Auto-Track from "Interview".');

    const orbit = plan.updated.find((j) => j.id === 'j2')!;
    expect(orbit).toMatchObject({ score: 4.1, status: 'Assessment', url: 'https://orbit.example/jobs/1', location: 'KL' });
    expect(orbit.activityLog?.at(-1)).toMatchObject({ source: 'sheet', fromStatus: 'Applied', toStatus: 'Assessment' });

    expect(plan.created).toHaveLength(1);
    expect(plan.created[0]).toMatchObject({ company: 'Vertex Robotics', score: 3.8, status: 'To Apply', location: 'Penang', notes: 'Dream job', sheetNotes: 'Dream job' });
  });

  test('a second sync with the same Sheet changes nothing, and JobFlow notes survive Sheet edits', () => {
    const first = planSheetSync(jobs(), grid(['Nimbus Labs', 'Graduate Software Engineer', 'Singapore', '4.6', 'Interview', 'Referral', '', '']), NOW.toISOString());
    const synced = jobs().map((j) => first.updated.find((u) => u.id === j.id) ?? j);
    const again = planSheetSync(synced, grid(['Nimbus Labs', 'Graduate Software Engineer', 'Singapore', '4.6', 'Interview', 'Referral', '', '']), NOW.toISOString());
    expect(again.counts).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 0 });

    // The Sheet's note changes; the Auto-Track note written in JobFlow stays below it.
    const edited = planSheetSync(synced, grid(['Nimbus Labs', 'Graduate Software Engineer', 'Singapore', '4.6', 'Interview', 'Referral from Amy, call Fri', '', '']), NOW.toISOString());
    expect(edited.updated[0].notes).toBe('Referral from Amy, call Fri\n\nAdded by Auto-Track from "Interview".');
  });

  test('blank cells keep JobFlow values, duplicates in the Sheet are skipped, a missing header is reported', () => {
    const plan = planSheetSync(
      jobs(),
      grid(['Orbit Labs', 'QA Intern', '', '', '', '', '', ''], ['Orbit Labs', 'QA Intern', 'Remote', '5', 'Offer', '', '', '']),
      NOW.toISOString(),
    );
    expect(plan.counts).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 1 });
    expect(planSheetSync(jobs(), [['Employer', 'Score'], ['Orbit', '4']]).missingRequired).toEqual(['role']);
  });

  test('a company written in Chinese is matched on the next sync, not added again', () => {
    const values = grid(['北京示例科技有限公司', 'SAP BI (Fresh Graduate)', 'KL', '3.5', 'To Apply', '', '', '']);
    const first = planSheetSync(jobs(), values, NOW.toISOString());
    expect(first.counts.added).toBe(1);
    const second = planSheetSync([...jobs(), ...first.created], values, NOW.toISOString());
    expect(second.counts).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 0 });
    // Different Chinese companies still count as different.
    const other = grid(['上海另一家公司', 'SAP BI (Fresh Graduate)', 'KL', '3.5', 'To Apply', '', '', '']);
    expect(planSheetSync([...jobs(), ...first.created], other, NOW.toISOString()).counts.added).toBe(1);
  });

  test('bilingual and "A / B" headers are recognised; Skip and Ineligible rows are not imported', () => {
    const values = [
      ['Applied / Status Flag (状态标记)', 'Company Name (公司名称)', 'Target Role / Programme (目标岗位/项目)', 'Location (地点)', 'Direct Apply Link (雇主专属页 / 官方直达链接)', 'Current Status (当前进度)', 'Score (评分)', 'Notes / Follow-up (备注)'],
      ['✅', 'Cognify AI Sdn Bhd', 'AI Solution Analyst', 'KL', 'https://x.example', 'Applied', '4.2/5', 'Good fit'],
      ['', 'Big Bank', 'Analyst', 'SG', '', 'Ineligible (SG Citizen/PR Only)', '4.0/5', ''],
      ['', 'Studio', 'Game QA', 'KL', '', 'Skip (2+ yrs exp)', '3.1/5', ''],
      ['', 'Orbit Labs', 'Dev Intern', 'KL', '', 'Consider', '3.9/5', ''],
    ];
    const sheet = parseSheet(values);
    expect(sheet.missingRequired).toEqual([]);
    expect(sheet.unmapped).toEqual(['Applied / Status Flag (状态标记)']);
    expect(sheet.excluded).toBe(2);
    expect(sheet.rows.map((r) => [r.input.company, r.input.score, r.input.status, r.input.url ?? null])).toEqual([
      ['Cognify AI Sdn Bhd', 4.2, 'Applied', 'https://x.example'],
      ['Orbit Labs', 3.9, 'To Apply', null],
    ]);
  });

  test('jobs saved with a job board as company are repaired from the one matching Sheet row', () => {
    const broken: JobApplication[] = [
      { id: 'b1', company: 'Jobstreet Applications', role: 'AI Solution Analyst was successfully', location: 'Not specified', score: 3, status: 'Applied', notes: 'Added by Auto-Track', updatedAt: '2026-12-01T00:00:00.000Z', activityLog: [{ id: 'l', source: 'email_ai', event: 'Applied', summary: 'Application received', timestamp: '2026-12-01T00:00:00.000Z' }] },
      { id: 'b2', company: 'Jobstreet Applications', role: 'Software Engineer was', location: 'Not specified', score: 3, status: 'Applied', updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'b3', company: 'Boostorder/Software Engineer - .NET', role: 'Software Engineer', location: 'Not specified', score: 3, status: 'Applied', updatedAt: '2026-12-01T00:00:00.000Z' },
    ];
    const plan = planSheetSync(
      broken,
      grid(
        ['Cognify AI Sdn Bhd', 'AI Solution Analyst (Fresh Grads Welcome)', 'KL', '4.2', 'Applied', '', '', ''],
        ['Nimbus', 'Software Engineer', 'KL', '4', 'Applied', '', '', ''],
        ['Orbit', 'Software Engineer', 'KL', '4', 'Applied', '', '', ''],
        ['Boostorder', 'Software Engineer - .NET (Sync Team)', 'KL', '4.2', 'Applied', '', '', ''],
      ),
      NOW.toISOString(),
    );
    const b1 = plan.updated.find((j) => j.id === 'b1')!;
    expect(b1).toMatchObject({ company: 'Cognify AI Sdn Bhd', role: 'AI Solution Analyst (Fresh Grads Welcome)', score: 4.2, location: 'KL' });
    expect(b1.activityLog?.[0].source).toBe('email_ai'); // Gmail history kept
    expect(plan.updated.find((j) => j.id === 'b3')).toMatchObject({ company: 'Boostorder', role: 'Software Engineer - .NET (Sync Team)' });
    // Two "Software Engineer" rows: ambiguous, so b2 is left alone and both rows are added.
    expect(plan.updated.find((j) => j.id === 'b2')).toBeUndefined();
    expect(plan.counts).toMatchObject({ added: 2, updated: 2 });
    expect(isBrokenJob(broken[1])).toBe(true);
    expect(isBrokenJob({ company: 'Nimbus Labs', role: 'QA Engineer' })).toBe(false);
  });

  test('status rules', () => {
    expect(sheetShouldChangeStatus('Applied', 'Interview')).toBe(true);
    expect(sheetShouldChangeStatus('Interview', 'Applied')).toBe(false);
    expect(sheetShouldChangeStatus('Interview', 'Rejected')).toBe(true);
    expect(sheetShouldChangeStatus('Offer', 'Rejected')).toBe(false);
    expect(sheetShouldChangeStatus('On Hold', 'Interview')).toBe(true);
    expect(sheetShouldChangeStatus('Applied', 'To Apply')).toBe(false);
  });

  test('notes merge', () => {
    expect(mergeNotes(undefined, undefined, 'From sheet')).toBe('From sheet');
    expect(mergeNotes('From sheet', 'From sheet', 'From sheet')).toBe('From sheet');
    expect(mergeNotes('Old sheet\n\nMine', 'Old sheet', 'New sheet')).toBe('New sheet\n\nMine');
    expect(mergeNotes('Mine', undefined, undefined)).toBe('Mine');
  });
});

test.describe('undoing a status change', () => {
  const job: JobApplication = {
    id: 'u1', company: 'Nimbus Labs', role: 'QA Engineer', location: 'KL', score: 4, status: 'Assessment', updatedAt: '2026-12-01T00:00:00.000Z',
    lastEventSummary: 'Assessment invite', actionRequired: 'Complete the test', actionDeadline: '2026-12-24', lastAutoUpdatedAt: '2026-12-01T00:00:00.000Z',
  };
  const email = { id: 'gmail-1', from: 'Nimbus Labs <hr@nimbuslabs.com>', subject: 'QA Engineer', body: '' };
  const parsed = { isJobRelated: true, company: 'Nimbus Labs', role: 'QA Engineer', reqId: null, event: 'Rejected' as const, actionRequired: null, actionDeadline: null, summary: 'Not successful' };

  test('a wrong email update is reverted with its to-do, survives storage, and the same email does not repeat it', () => {
    const rejected = runAutoTrack([job], [], [{ email, parsed, parser: 'gemini' }], NOW.toISOString()).changedJobs[0];
    expect(rejected).toMatchObject({ status: 'Rejected', actionRequired: undefined });

    const stored = fromUnknown('u1', toFirestore(rejected))!;
    const undone = undoStatusChange(stored, '2026-12-20T04:00:00.000Z')!;
    expect(undone).toMatchObject({ status: 'Assessment', actionRequired: 'Complete the test', actionDeadline: '2026-12-24', lastEventSummary: 'Assessment invite' });
    expect(undone.activityLog?.at(-1)).toMatchObject({ source: 'manual', fromStatus: 'Rejected', toStatus: 'Assessment', undo: true });
    expect(undoableChange(undone)).toBeNull();

    const again = runAutoTrack([undone], [], [{ email, parsed, parser: 'gemini' }], NOW.toISOString());
    expect(again.changedJobs).toEqual([]);
    expect(again.counts.duplicates).toBe(1);
  });

  test('a Sheet change that was undone comes back only when the cell changes', () => {
    const grid = (status: string) => [['Company', 'Role', 'Location', 'Score', 'Status', 'Notes'], ['Nimbus Labs', 'QA Engineer', 'KL', '4', status, '']];
    const start: JobApplication = { ...job, status: 'To Apply' };
    const applied = planSheetSync([start], grid('Applied'), NOW.toISOString()).updated[0];
    expect(applied).toMatchObject({ status: 'Applied', sheetStatus: 'Applied' });

    // Also for changes saved before sheetStatus existed.
    for (const from of [applied, { ...applied, sheetStatus: undefined }]) {
      const undone = undoStatusChange(from)!;
      expect(undone.status).toBe('To Apply');
      expect(planSheetSync([undone], grid('Applied'), NOW.toISOString()).updated).toEqual([]);
      expect(planSheetSync([undone], grid('Interview'), NOW.toISOString()).updated[0].status).toBe('Interview');
    }
  });

  test('only the change that set the current status can be undone', () => {
    const log = [{ id: 'a', source: 'manual' as const, event: 'x', summary: 'x', timestamp: '2026-12-01T00:00:00.000Z', fromStatus: 'Applied' as const, toStatus: 'Interview' as const }];
    expect(undoableChange({ ...job, status: 'Interview', activityLog: log })?.id).toBe('a');
    expect(undoableChange({ ...job, status: 'Offer', activityLog: log })).toBeNull();
    expect(undoStatusChange(job)).toBeNull();
  });
});

test.describe('Sheet column check', () => {
  const row = ['Nimbus Labs', 'QA Engineer', 'KL', '4', 'Applied', 'Call Amy'];
  const full = ['Company', 'Role', 'Location', 'Score', 'Status', 'Notes'];
  const issuesOf = (headers: string[]) => columnIssues(parseSheet([headers, row]));

  test('a renamed column is reported as missing and unknown, and asked about once', () => {
    const issues = issuesOf(['Company', 'Role', 'Location', 'Fit %', 'Status', 'Notes']);
    expect(issues).toEqual(['missing:score', 'missing:url', 'missing:reqId', 'missing:appliedAt', 'missing:category', 'unknown:Fit %']);
    expect(checkColumns(issues, []).unconfirmed).toEqual(issues);

    const { accepted, unconfirmed } = checkColumns(issues, [], issues);
    expect(unconfirmed).toEqual([]);
    // Fixed in the Sheet, then broken again: ask again.
    const fixed = checkColumns(issuesOf(full), accepted);
    expect(fixed.unconfirmed).toEqual([]);
    expect(checkColumns(issues, fixed.accepted).unconfirmed).toEqual(['missing:score', 'unknown:Fit %']);
  });

  test('without the Notes or Status column nothing already synced is lost', () => {
    const first = planSheetSync([], [full, row], NOW.toISOString()).created;
    expect(first[0]).toMatchObject({ notes: 'Call Amy', sheetStatus: 'Applied' });
    const plan = planSheetSync(first, [['Company', 'Role', 'Location', 'Score', 'Progress', 'Memo'], row], NOW.toISOString());
    expect(plan.updated).toEqual([]);
  });

  test('unconfirmed missing Status: existing jobs update, new rows are held back', () => {
    const first = planSheetSync([], [full, row], NOW.toISOString()).created;
    const values = [['Company', 'Role', 'Score'], ['Nimbus Labs', 'QA Engineer', '5'], ['Orbit Labs', 'Dev Intern', '3']];
    const plan = planSheetSync(first, values, '2026-12-21T03:00:00.000Z', { addRows: false });
    expect(plan.counts).toEqual({ added: 0, updated: 1, unchanged: 0, skipped: 0, held: 1 });
    expect(plan.updated[0].score).toBe(5);
  });
});

test.describe('matching by sender domain', () => {
  const mk = (id: string, company: string, role: string, extra: Partial<JobApplication> = {}): JobApplication => ({
    id, company, role, location: 'KL', score: null, status: 'Applied', updatedAt: '2026-12-01T00:00:00.000Z', ...extra,
  });
  const match = (jobs: JobApplication[], from: string, company: string | null, role: string | null, subject = 'Your application') =>
    matchJob(jobs, { isJobRelated: true, company, role, reqId: null, event: 'Interview', actionRequired: null, actionDeadline: null, summary: '' }, { from, subject, body: '' });

  test('reads the company part of a domain and ignores shared ones', () => {
    expect(senderDomain('HR <careers@mail.acme.com.my>')).toBe('acme.com.my');
    expect(senderDomain('jobs@acme.io')).toBe('acme.io');
    for (const from of ['x@jobstreet.com', 'x@e.linkedin.com', 'x@gmail.com', 'x@career5.successfactors.eu', 'x@hackerrankforwork.com', 'x@recruitee-email.com', 'x@hirevue-app.eu', 'no address']) {
      expect(senderDomain(from), from).toBeNull();
    }
    expect(domainNamesCompany('fdmgroup', 'FDM Group Malaysia')).toBe(true);
    expect(domainNamesCompany('nus', 'National University of Singapore (NUS)')).toBe(true);
    expect(domainNamesCompany('data', 'Big Data Sdn Bhd')).toBe(false);
  });

  test('links differently written company names, but not another role or a tie', () => {
    const jobs = [mk('k1', 'Konica Minolta Malaysia', 'Odoo Developer'), mk('k2', 'Konica Minolta Malaysia', 'Data Analyst'), mk('n', 'Nimbus Labs', 'Odoo Developer')];
    const from = 'Talent <hr@konicaminolta.com>';
    expect(match(jobs, from, 'Konica Minolta Business Solutions', 'Odoo Developer')).toMatchObject({ job: { id: 'k1' }, by: 'domain' });
    expect(match(jobs, from, 'Konica Minolta Business Solutions', 'Sales Executive')).toBeNull();
    expect(match(jobs, from, 'Konica Minolta Business Solutions', null)).toBeNull(); // two active roles
    expect(match([...jobs, mk('k3', 'Konica Minolta', 'Odoo Developer')], from, 'KM Business Solutions', 'Odoo Developer')).toBeNull();
    expect(match(jobs, 'Jobs <x@jobstreet.com>', 'Other Company', 'Odoo Developer')).toBeNull();
  });

  test('a domain learned from earlier emails helps only when no company was read, and never when two companies share it', () => {
    const log = (id: string) => [{ id, source: 'email_ai' as const, event: 'Applied', summary: '', timestamp: '2026-12-01T00:00:00.000Z', emailDomain: 'peopleportal.io' }];
    const a = mk('a', 'Nimbus Labs', 'QA Engineer', { activityLog: log('1') });
    const b = mk('b', 'Orbit Labs', 'Dev Intern', { activityLog: log('2') });
    const from = 'noreply@peopleportal.io';
    expect(match([a], from, null, 'QA Engineer')).toMatchObject({ job: { id: 'a' }, by: 'domain' });
    expect(match([a], from, 'Vertex Robotics', 'QA Engineer')).toBeNull();
    expect(match([a, b], from, null, 'QA Engineer')).toBeNull();
  });
});
