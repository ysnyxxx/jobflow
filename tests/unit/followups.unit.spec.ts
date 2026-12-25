import { expect, test } from '@playwright/test';
import { appliedDay, outcomeOf } from '../../src/lib/applicationHistory';
import { runAutoTrack } from '../../src/lib/autoTrackService';
import { parseJobsCsv } from '../../src/lib/csv';
import { dayOf, daysBetween, formatWhen, normalizeDay, normalizeWhen } from '../../src/lib/dates';
import { draftEmail, suggestedDraft } from '../../src/lib/emailDrafts';
import { followUpFor, followUps, upcomingInterviews } from '../../src/lib/followUps';
import { buildFunnel, channelOf, directionOf } from '../../src/lib/funnel';
import { fromUnknown, toFirestore } from '../../src/lib/jobCodec';
import { sanitizeParsed } from '../../src/lib/server/gemini';
import { planSheetSync } from '../../src/lib/sheetSync';
import { undoStatusChange } from '../../src/lib/undoStatus';
import type { ActivityLogEntry, JobApplication, JobStatus, ParsedEmail } from '../../src/types/job';

const NOW = new Date('2026-12-20T03:00:00Z');
const job = (extra: Partial<JobApplication> = {}): JobApplication => ({
  id: 'a', company: 'Nimbus Labs', role: 'QA Engineer', location: 'KL', score: 4, status: 'Applied', updatedAt: '2026-12-01T00:00:00.000Z', ...extra,
});
const change = (fromStatus: JobStatus, toStatus: JobStatus, day: string, extra: Partial<ActivityLogEntry> = {}): ActivityLogEntry => ({
  id: `${toStatus}-${day}`, source: 'manual', event: 'Status changed', summary: '', timestamp: `${day}T04:00:00.000Z`, fromStatus, toStatus, ...extra,
});

test.describe('dates', () => {
  test('uses the Malaysian calendar day', () => {
    expect(dayOf('2026-12-19T17:00:00Z')).toBe('2026-12-20');
    expect(dayOf('nope')).toBeNull();
    expect(daysBetween('2026-12-28', '2027-01-04')).toBe(7);
  });

  test('reads common formats, day first, and rejects impossible dates', () => {
    for (const v of ['2026-12-16', '16/12/2026', '16 Dec 2026', 'Dec 16, 2026', '2026-12-16T09:00:00Z']) expect(normalizeDay(v), v).toBe('2026-12-16');
    for (const v of ['', 'soon', '2026-02-30', '12/16/2026', undefined]) expect(normalizeDay(v), String(v)).toBeUndefined();
    expect(normalizeWhen('2026-12-28T14:30')).toBe('2026-12-28T14:30');
    expect(normalizeWhen('2026-12-28T29:30')).toBe('2026-12-28');
    expect(formatWhen('2026-12-28T14:30')).toBe('28 Dec 2026, 14:30');
  });
});

test.describe('follow-ups', () => {
  const after = (appliedAt: string, extra: Partial<JobApplication> = {}) => followUpFor(job({ appliedAt, ...extra }), NOW);

  test('reminds after 7 days and is overdue after 14', () => {
    expect(after('2026-12-14')).toBeNull(); // 6 days
    expect(after('2026-12-13')).toMatchObject({ kind: 'application', days: 7, overdue: false });
    expect(after('2026-12-07')).toMatchObject({ days: 13, overdue: false });
    expect(after('2026-12-06')).toMatchObject({ days: 14, overdue: true });
  });

  test('a follow-up restarts the count, and a reply ends it', () => {
    expect(after('2026-12-01', { followedUpAt: '2026-12-18' })).toBeNull();
    expect(after('2026-12-01', { followedUpAt: '2026-12-12' })).toMatchObject({ days: 8, overdue: false, since: 'followedUp' });
    for (const status of ['To Apply', 'Assessment', 'Rejected', 'Offer', 'On Hold'] as const) expect(after('2026-12-01', { status })).toBeNull();
  });

  test('no known date means no reminder', () => {
    expect(followUpFor(job(), NOW)).toBeNull();
  });

  test('reminds 5 days after an interview, listed before applications', () => {
    const interview = (interviewAt: string) => job({ id: 'i', status: 'Interview', interviewAt });
    expect(followUpFor(interview('2026-12-16T10:00'), NOW)).toBeNull();
    expect(followUpFor(interview('2026-12-15T10:00'), NOW)).toMatchObject({ kind: 'afterInterview', days: 5 });
    expect(followUps([job({ appliedAt: '2026-11-01' }), interview('2026-12-15')], NOW).map((f) => f.job.id)).toEqual(['i', 'a']);
  });

  test('upcoming interviews: soonest first, undated last, past ones left out', () => {
    const at = (id: string, interviewAt?: string) => job({ id, status: 'Interview', interviewAt });
    const list = upcomingInterviews([at('none'), at('later', '2026-12-28'), at('past', '2026-12-19'), at('today', '2026-12-20T16:00')], NOW);
    expect(list.map((u) => [u.job.id, u.days])).toEqual([['today', 0], ['later', 8], ['none', null]]);
  });
});

test.describe('email drafts', () => {
  test('follow-up names the role, Req ID and date', () => {
    const d = draftEmail(job({ reqId: 'R1', appliedAt: '2026-12-06' }), 'application', 'Sam Lee');
    expect(d.subject).toBe('Following up on my application: QA Engineer (Req ID: R1)');
    expect(d.body).toContain('Dear Nimbus Labs Hiring Team,');
    expect(d.body).toContain('on 6 December 2026');
    expect(d.body).toMatch(/Kind regards,\nSam Lee$/);
  });

  test('confirms a known time, and offers slots when there is none', () => {
    const j = job({ status: 'Interview', interviewAt: '2026-12-28T14:30' });
    expect(suggestedDraft(j, '2026-12-20')).toBe('confirmInterview');
    expect(suggestedDraft(j, '2026-12-29')).toBe('afterInterview');
    expect(draftEmail(j, 'confirmInterview').body).toContain('available on 28 December 2026 at 14:30');
    expect(draftEmail(job({ status: 'Interview' }), 'confirmInterview').body).toContain('[option 1]');
  });

  test('never writes "Unknown company" or "Unknown role"', () => {
    const d = draftEmail(job({ company: 'Unknown company', role: 'Unknown role' }), 'application');
    expect(d.subject + d.body).not.toMatch(/unknown/i);
  });
});

test.describe('application history and reply rates', () => {
  test('reply days use the email date, not the sync date', () => {
    const j = job({ status: 'Assessment', appliedAt: '2026-12-01', activityLog: [change('Applied', 'Assessment', '2026-12-10', { emailDate: '2026-12-08T02:00:00.000Z' })] });
    expect(outcomeOf(j)).toEqual({ replied: true, interviewed: false, daysToReply: 7 });
  });

  test('an undone or moved-back stage does not count', () => {
    const wrong = change('Applied', 'Interview', '2026-12-10');
    const undo = change('Interview', 'Applied', '2026-12-10', { id: 'u', undo: true });
    expect(outcomeOf(job({ activityLog: [wrong, undo] }))).toMatchObject({ replied: false, interviewed: false });
    expect(outcomeOf(job({ activityLog: [wrong, change('Interview', 'Applied', '2026-12-11')] }))).toMatchObject({ replied: false });
  });

  test('an interview still counts after a rejection; jobs not applied to are left out', () => {
    const log = [change('Applied', 'Interview', '2026-12-05'), change('Interview', 'Rejected', '2026-12-12')];
    expect(outcomeOf(job({ status: 'Rejected', appliedAt: '2026-12-01', activityLog: log }))).toEqual({ replied: true, interviewed: true, daysToReply: 4 });
    expect(outcomeOf(job({ status: 'To Apply' }))).toBeNull();
    expect(outcomeOf(job({ status: 'On Hold' }))).toBeNull();
  });

  test('groups by role type, title before category', () => {
    const cases: [string, string, string][] = [
      ['QA Engineer', 'QA / Mobile & Web Testing', 'QA'],
      ['Flutter Developer', 'Mobile App (Flutter)', 'Mobile'],
      ['Game Frontend Developer', 'Mobile & Browser Games', 'Game / Unity'],
      ['AI Engineer', 'AI / Software Engineering', 'AI'],
      ['Software Engineer (Full-Stack, AI-Assisted Development)', 'Full-Stack', 'Software / Full-stack'],
      ['Full Stack Developer', 'Full-Stack / AI', 'Software / Full-stack'],
      ['Shell Graduate Program 2027', 'MNC Graduate Programme', 'Graduate programme'],
      ['IT Support Officer', 'IT Support', 'Other'],
      ['Software Engineer', '', 'Software / Full-stack'],
    ];
    for (const [role, category, want] of cases) expect(directionOf({ role, category }), role).toBe(want);
  });

  test('groups by the link host', () => {
    const cases: [string | undefined, string][] = [
      ['https://my.jobstreet.com/job/1', 'Jobstreet'],
      ['https://www.linkedin.com/jobs/1', 'LinkedIn'],
      ['https://malaysia.indeed.com/x', 'Indeed'],
      ['https://shell.wd3.myworkdayjobs.com/x', 'Company site'],
      ['https://notlinkedin.com/', 'Company site'],
      ['', 'No link'],
      [undefined, 'No link'],
    ];
    for (const [url, want] of cases) expect(channelOf({ url }), String(url)).toBe(want);
  });

  test('the total equals the sum of the groups', () => {
    const jobs = [
      job({ appliedAt: '2026-12-01' }),
      job({ role: 'AI Engineer', status: 'Interview', appliedAt: '2026-12-01', activityLog: [change('Applied', 'Interview', '2026-12-05')] }),
      job({ status: 'Rejected' }),
      job({ status: 'To Apply' }),
    ];
    for (const by of ['direction', 'channel'] as const) {
      const { rows, total } = buildFunnel(jobs, by);
      expect(total).toMatchObject({ applied: 3, replied: 2, interviewed: 1, avgDays: 4 });
      for (const k of ['applied', 'replied', 'interviewed'] as const) expect(rows.reduce((n, r) => n + r[k], 0)).toBe(total[k]);
    }
  });
});

test.describe('new dates through sync, storage and undo', () => {
  const parsed = (extra: Partial<ParsedEmail>): ParsedEmail => ({
    isJobRelated: true, company: 'Nimbus Labs', role: 'QA Engineer', reqId: null, event: 'Interview', actionRequired: null, actionDeadline: null, summary: 's', ...extra,
  });
  const email = { id: 'm1', from: 'hr@nimbus.example', subject: 'x', body: 'x', receivedAt: '2026-12-18T02:00:00.000Z' };

  const sync = (j: JobApplication, extra: Partial<ParsedEmail>) =>
    runAutoTrack([j], [], [{ email, parsed: parsed(extra), parser: 'gemini' }], NOW.toISOString()).changedJobs[0];

  test('an email saves its date and the interview date, and undo takes the interview date back', () => {
    const before = job({ appliedAt: '2026-12-01' });
    const updated = sync(before, { interviewAt: '2026-12-28T14:30' });
    expect(updated).toMatchObject({ status: 'Interview', interviewAt: '2026-12-28T14:30' });
    expect(updated.activityLog!.at(-1)).toMatchObject({ emailDate: email.receivedAt });
    expect(fromUnknown(updated.id, toFirestore(updated))).toEqual(JSON.parse(JSON.stringify(updated)));
    const undone = undoStatusChange(updated)!;
    expect(undone.interviewAt).toBeUndefined();
    expect(undone.appliedAt).toBe('2026-12-01');
  });

  test('a confirmation fills a missing application date but does not replace one', () => {
    expect(appliedDay(sync(job({ status: 'To Apply' }), { event: 'Applied' }))).toBe('2026-12-18');
    expect(appliedDay(sync(job({ appliedAt: '2026-12-10' }), { event: 'Applied' }))).toBe('2026-12-10');
  });

  test('Gemini interview dates are checked', () => {
    const raw = { isJobRelated: true, company: 'A', role: 'B', reqId: null, event: 'Interview', actionRequired: null, actionDeadline: null, summary: 's' };
    expect(sanitizeParsed({ ...raw, interview: { status: 'confirmed', date: '2026-12-28', startTime: '14:30' } }).interviewAt).toBe('2026-12-28T14:30');
    expect(sanitizeParsed({ ...raw, interview: { status: 'confirmed', date: 'next week', startTime: '14:30' } }).interviewAt).toBeNull();
  });

  test('the Sheet fills date and category without an activity entry, and keeps them when a cell is empty', () => {
    const head = ['Company Name', 'Target Role / Programme', 'Category / Track (赛道分类)', 'Application Date (投递日期)', 'Current Status'];
    const syncRow = (j: JobApplication, category: string, date: string) => planSheetSync([j], [head, ['Nimbus Labs', 'QA Engineer', category, date, 'Applied']], NOW.toISOString());
    const start = job({ sheetStatus: 'Applied' });
    const filled = syncRow(start, 'QA', '2026-12-16').updated[0];
    expect(filled).toMatchObject({ appliedAt: '2026-12-16', category: 'QA', updatedAt: start.updatedAt });
    expect(filled.activityLog ?? []).toEqual([]);
    expect(syncRow(filled, 'QA', '2026-12-16').updated).toEqual([]);
    expect(syncRow(filled, '', '').updated).toEqual([]);
  });

  test('CSV import reads the new columns', () => {
    const { rows } = parseJobsCsv('Company,Role,Application Date,Interview Date,Category\nA,B,16/12/2026,2026-12-28T14:30,QA');
    expect(rows[0]).toMatchObject({ appliedAt: '2026-12-16', interviewAt: '2026-12-28T14:30', category: 'QA' });
  });
});
