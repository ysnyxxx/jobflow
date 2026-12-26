import { expect, test } from '@playwright/test';
import { runAutoTrack } from '../../src/lib/autoTrackService';
import { buildGoogleCalendarUrl, buildInterviewEvent, calendarEventBody, calendarState, calendarVersion, interviewFor, mergeInterviewEvent, normalizeTimeZone, whenOf } from '../../src/lib/interview';
import { upcomingInterviews } from '../../src/lib/followUps';
import { createSampleJobs, refreshSamples, sampleStamp } from '../../src/lib/mockData';
import { fromUnknown, toFirestore } from '../../src/lib/jobCodec';
import { eventIdFor, syncInterview, upsertEvent, type CalendarApi } from '../../src/lib/server/calendar';
import { sanitizeParsed } from '../../src/lib/server/gemini';
import { undoStatusChange } from '../../src/lib/undoStatus';
import type { InterviewEvent, JobApplication } from '../../src/types/job';

const NOW = '2026-12-20T02:00:00.000Z';
const GMAIL = 'https://mail.google.com/mail/u/0/#all/18c1f2ab';
const MEET = 'https://meet.example.com/abc?pwd=S3cret&x=1';
const email = { links: [{ id: 1, url: 'https://acme.example/careers', text: 'Careers' }, { id: 2, url: MEET, text: 'Join' }], gmailUrl: GMAIL };
const answer = { status: 'confirmed', date: '2026-12-28', startTime: '14:30', endTime: null, timezone: null, meetingLinkId: 2, location: null, round: 'HR Screen', interviewer: 'Maya Tan' };
const event = (over: Partial<InterviewEvent> = {}): InterviewEvent => ({ ...buildInterviewEvent(email, answer)!, ...over });
const job = (over: Partial<JobApplication> = {}): JobApplication => ({ id: 'a', company: 'Acme & Co', role: 'QA Engineer', location: 'KL', score: 4, status: 'Interview', updatedAt: NOW, interviewAt: '2026-12-28T14:30', interviewEvent: event(), ...over });
const params = (e: InterviewEvent, j = job()) => new URL(buildGoogleCalendarUrl(j, e)!).searchParams;

test.describe('Interview details', () => {
  test('the meeting link is resolved by number and must be http(s)', () => {
    expect(event()).toMatchObject({ meetingUrl: MEET, endTime: '15:30', timezone: 'Asia/Kuala_Lumpur', gmailUrl: GMAIL });
    expect(buildInterviewEvent(email, { ...answer, meetingLinkId: 9 })!.meetingUrl).toBeNull();
    expect(buildInterviewEvent(email, { ...answer, meetingLinkId: MEET })!.meetingUrl).toBeNull();
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'zoommtg://zoom.us/join']) {
      expect(buildInterviewEvent({ links: [{ id: 2, url, text: 'Join' }] }, answer)!.meetingUrl, url).toBeNull();
      expect(fromUnknown('a', { ...job(), interviewEvent: { ...event(), meetingUrl: url, calendarHtmlLink: url } })!.interviewEvent, url).toMatchObject({ meetingUrl: null, calendarHtmlLink: null });
    }
  });

  test('a malformed answer never reaches the job', () => {
    const raw = { isJobRelated: true, company: 'Acme', role: 'QA', event: 'Interview', summary: 's' };
    expect(sanitizeParsed({ ...raw, interview: answer }, email)).toMatchObject({ interviewAt: '2026-12-28T14:30', interviewEvent: { round: 'HR Screen' } });
    expect(sanitizeParsed({ ...raw, interview: { ...answer, startTime: '25:00' } }, email)).toMatchObject({ interviewAt: '2026-12-28', interviewEvent: { startTime: null, endTime: null } });
    expect(sanitizeParsed({ ...raw, interview: { ...answer, date: 'next week', status: 'maybe' } }, email).interviewEvent).toBeNull();
    expect(sanitizeParsed({ ...raw, isJobRelated: false, interview: answer }, email).interviewEvent).toBeNull();
    expect(sanitizeParsed(raw, email)).toMatchObject({ interviewAt: null, interviewEvent: null });
  });

  test('time zones: names, abbreviations and offsets', () => {
    for (const v of [null, '', 'MYT', '+08:00', 'GMT+8', 'local time', 'Mars/Base']) expect(normalizeTimeZone(v), String(v)).toBe('Asia/Kuala_Lumpur');
    expect(normalizeTimeZone('India Standard Time')).toBe('Asia/Kolkata');
    expect(normalizeTimeZone('SGT')).toBe('Asia/Singapore');
    expect(normalizeTimeZone('America/New_York')).toBe('America/New_York');
    expect(normalizeTimeZone('UTC+5:30')).toBe('+05:30');
  });
});

test.describe('Google Calendar link', () => {
  test('dates, time zone, title, place and notes', () => {
    const p = params(event());
    expect(Object.fromEntries(p)).toMatchObject({ action: 'TEMPLATE', text: '[Interview] Acme & Co — QA Engineer (HR Screen)', dates: '20261228T143000/20261228T153000', ctz: 'Asia/Kuala_Lumpur', location: MEET });
    expect(p.get('details')).toContain('Maya Tan');
    expect(p.get('details')).toContain(GMAIL);
    expect(params(event({ round: null })).get('text')).toBe('[Interview] Acme & Co — QA Engineer');
    expect(params(event({ meetingUrl: null, location: 'Level 5, KL Sentral' })).get('location')).toBe('Level 5, KL Sentral');
  });

  test('a missing end is one hour later, also past midnight', () => {
    expect(params(event({ endTime: null })).get('dates')).toBe('20261228T143000/20261228T153000');
    expect(params(event({ date: '2026-12-31', startTime: '23:30', endTime: null })).get('dates')).toBe('20261231T233000/20270101T003000');
  });

  test('all-day, offset zones and no date', () => {
    expect(params(event({ startTime: null, endTime: null })).get('dates')).toBe('20261228/20261229');
    const p = params(event({ timezone: '+05:30' }));
    expect(p.get('dates')).toBe('20261228T090000Z/20261228T100000Z');
    expect(p.has('ctz')).toBe(false);
    expect(buildGoogleCalendarUrl(job(), event({ date: null }))).toBeNull();
  });

  test('text from an email cannot add parameters', () => {
    const url = buildGoogleCalendarUrl(job({ company: 'A&add=x@evil.example#' }), event())!;
    expect(new URL(url).searchParams.has('add')).toBe(false);
    expect(new URL(url).hash).toBe('');
  });

  test('the API event has the same times, and a proposed one is tentative', () => {
    expect(calendarEventBody(job(), event())).toMatchObject({ start: { dateTime: '2026-12-28T14:30:00', timeZone: 'Asia/Kuala_Lumpur', date: null }, end: { dateTime: '2026-12-28T15:30:00' }, status: 'confirmed' });
    expect(calendarEventBody(job(), event({ timezone: '+05:30' }))!.start.dateTime).toBe('2026-12-28T14:30:00+05:30');
    expect(calendarEventBody(job(), event({ startTime: null, endTime: null, status: 'proposed' }))).toMatchObject({ start: { date: '2026-12-28', dateTime: null }, end: { date: '2026-12-29' }, status: 'tentative' });
  });
});

test.describe('Interview changes', () => {
  const synced = event({ calendarEventId: 'ev1', calendarHtmlLink: 'https://www.google.com/calendar/event?eid=1', syncedAt: NOW, syncedVersion: calendarVersion(event()) });

  test('a date changed in the form or the Sheet wins and keeps the length', () => {
    const e = interviewFor(job({ interviewEvent: { ...synced, endTime: '15:00' }, interviewAt: '2026-12-29T09:00' }))!;
    expect(e).toMatchObject({ date: '2026-12-29', startTime: '09:00', endTime: '09:30', calendarEventId: 'ev1' });
    expect(calendarState(e)).toBe('outdated');
    expect(calendarState(interviewFor(job({ interviewEvent: synced }))!)).toBe('synced');
    expect(interviewFor(job({ interviewEvent: undefined }))).toMatchObject({ date: '2026-12-28', endTime: '15:30', status: 'confirmed' });
    expect(interviewFor(job({ interviewAt: undefined }))).toMatchObject({ date: null, status: 'confirmed' });
    expect(interviewFor(job({ status: 'Applied' }))).toBeNull();
  });

  test('rescheduling keeps the Calendar event; a new round does not take it over', () => {
    const moved = mergeInterviewEvent(synced, event({ status: 'rescheduled', date: '2026-12-30', meetingUrl: null }), NOW);
    expect(moved).toMatchObject({ date: '2026-12-30', calendarEventId: 'ev1', meetingUrl: MEET });
    expect(calendarState(moved)).toBe('outdated');
    expect(mergeInterviewEvent(synced, event({ round: 'Technical', date: '2027-01-05' }), NOW).calendarEventId).toBeUndefined();
    expect(mergeInterviewEvent(synced, event({ round: null, date: '2027-01-05' }), '2026-12-30T00:00:00Z').calendarEventId).toBeUndefined();
    // The same interview named differently in a reminder.
    expect(mergeInterviewEvent(synced, event({ round: 'Phone screen' }), NOW).calendarEventId).toBe('ev1');
  });

  test('an email without a date does not remove one, a reschedule without a date does', () => {
    const none = { date: null, startTime: null, endTime: null };
    expect(mergeInterviewEvent(synced, event({ ...none, status: 'proposed' }), NOW).date).toBe('2026-12-28');
    expect(mergeInterviewEvent(synced, event({ ...none, status: 'confirmed' }), NOW).date).toBe('2026-12-28');
    // An interview that has already taken place does not lend its date to the next round.
    expect(mergeInterviewEvent(synced, event({ ...none, status: 'proposed' }), '2026-12-30T00:00:00Z')).toMatchObject({ date: null, status: 'proposed' });
    expect(whenOf(mergeInterviewEvent(synced, event({ ...none, status: 'rescheduled' }), NOW))).toBeUndefined();
  });

  const run = (j: JobApplication, over: object, eventName: 'Interview' | null = 'Interview') =>
    runAutoTrack([j], [], [{ email: { id: 'gmail-1', from: '', subject: 'x', body: '' }, parsed: sanitizeParsed({ isJobRelated: true, company: 'Acme & Co', role: 'QA Engineer', event: eventName, summary: 's', interview: { ...answer, ...over } }, email), parser: 'gemini' }], NOW).changedJobs[0];

  test('a cancelled interview leaves the list, unless it is still in Calendar', () => {
    const off = run(job(), { status: 'cancelled', date: null }, null);
    expect(off).toMatchObject({ status: 'Interview', interviewAt: undefined, interviewEvent: { status: 'cancelled', date: '2026-12-28' } });
    expect(upcomingInterviews([off], new Date(NOW))).toHaveLength(0);
    const inCalendar = run(job({ interviewEvent: synced }), { status: 'cancelled', date: null }, null);
    expect(upcomingInterviews([inCalendar], new Date(NOW))).toHaveLength(1);
    // A new date entered later is a new booking.
    expect(interviewFor({ ...off, interviewAt: '2027-01-04T10:00' })).toMatchObject({ status: 'rescheduled', date: '2027-01-04' });
  });

  test('details survive storage, and undo restores them', () => {
    const invited = run(job({ status: 'Applied', interviewAt: undefined, interviewEvent: undefined }), {});
    expect(invited).toMatchObject({ status: 'Interview', interviewAt: '2026-12-28T14:30' });
    const stored = fromUnknown('a', toFirestore(invited))!;
    expect(stored.interviewEvent).toMatchObject({ meetingUrl: MEET, interviewer: 'Maya Tan' });
    expect(undoStatusChange(stored)).toMatchObject({ status: 'Applied', interviewEvent: undefined });
    // Already in Calendar: remembered, so it can still be removed there.
    expect(undoStatusChange({ ...stored, interviewEvent: { ...stored.interviewEvent!, calendarEventId: 'ev1' } })!.interviewEvent).toMatchObject({ status: 'cancelled', calendarEventId: 'ev1' });
  });
});

test.describe('Calendar API sync', () => {
  const httpError = (status: number) => Object.assign(new Error(String(status)), { response: { status } });
  /** Behaves like Google: ids are unique, and a deleted id stays taken. */
  function fakeApi(events = new Map<string, string>()) {
    const calls: string[] = [];
    const api: CalendarApi = {
      insert: async (id) => {
        calls.push(`insert ${id}`);
        if (events.has(id)) throw httpError(409);
        events.set(id, 'confirmed');
        return { id, htmlLink: `https://www.google.com/calendar/event?eid=${id}` };
      },
      patch: async (id) => {
        calls.push(`patch ${id}`);
        if (!events.has(id)) throw httpError(404);
        events.set(id, 'confirmed');
        return { id };
      },
      remove: async (id) => {
        calls.push(`remove ${id}`);
        if (events.get(id) !== 'confirmed') throw httpError(410);
        events.set(id, 'cancelled');
      },
    };
    return { api, calls, events };
  }
  const body = calendarEventBody(job(), event())!;

  test('creates once, then updates the same event', async () => {
    const { api, calls, events } = fakeApi();
    const first = await upsertEvent(api, null, 'new1', body);
    await upsertEvent(api, first.id, 'new2', body);
    await upsertEvent(api, null, 'new1', body); // the first answer was lost
    expect(calls).toEqual(['insert new1', 'patch new1', 'insert new1', 'patch new1']);
    expect(events.size).toBe(1);
    await expect(upsertEvent({ ...api, patch: async () => Promise.reject(httpError(500)) }, 'new1', 'new2', body)).rejects.toThrow('500');
    expect(events.size).toBe(1);
    await upsertEvent(api, 'deleted-for-good', 'new3', body);
    expect(calls.slice(-2)).toEqual(['patch deleted-for-good', 'insert new3']);
  });

  test('event ids are stable and valid for Google', () => {
    const id = eventIdFor('u', 'a', event());
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(eventIdFor('u', 'a', event())).toBe(id);
    expect(eventIdFor('u', 'b', event())).not.toBe(id);
  });

  /** Just enough Firestore for syncInterview. */
  function fakeDb(docs: Record<string, Record<string, unknown> | undefined>) {
    const ref = (path: string) => ({ path, get: async () => ({ data: () => docs[path] }), set: async (d: object) => void (docs[path] = { ...docs[path], ...d }) });
    return {
      doc: ref,
      collection: (c: string) => ({ doc: (id: string) => ref(`${c}/${id}`) }),
      runTransaction: (fn: (tx: unknown) => unknown) => fn({ get: (r: ReturnType<typeof ref>) => r.get(), update: (r: { path: string }, d: object) => void (docs[r.path] = { ...docs[r.path], ...d }) }),
    } as unknown as Parameters<typeof syncInterview>[0];
  }

  test('saves, updates and removes, writing only the interview field', async () => {
    const saved = toFirestore(job());
    const docs: Record<string, Record<string, unknown> | undefined> = { 'users/u/private/gmail': { refreshToken: 'gmail' }, 'users/u/jobs/a': saved };
    const db = fakeDb(docs);
    const { api, calls, events } = fakeApi();
    expect(await syncInterview(db, 'u', 'a', 'save', () => api)).toMatchObject({ ok: false, code: 'not_connected' });
    expect(calls).toEqual([]);

    docs['users/u/private/calendar'] = { refreshToken: 'cal' };
    for (let i = 0; i < 2; i++) expect(await syncInterview(db, 'u', 'a', 'save', () => api)).toMatchObject({ ok: true });
    expect(events.size).toBe(1);
    const after = docs['users/u/jobs/a']!;
    expect(Object.keys(after).filter((k) => after[k] !== saved[k])).toEqual(['interviewEvent']);
    expect(calendarState(fromUnknown('a', after)!.interviewEvent!)).toBe('synced');

    expect(await syncInterview(db, 'u', 'a', 'remove', () => api)).toMatchObject({ ok: true, interviewEvent: { calendarEventId: null } });
    expect(await syncInterview(db, 'u', 'a', 'save', () => api)).toMatchObject({ ok: true });
    expect([...events.values()]).toEqual(['confirmed']);
    expect(docs['users/u/private/gmail']).toEqual({ refreshToken: 'gmail' });
  });

  test('nothing is sent for a cancelled or undated interview, and lost access only affects Calendar', async () => {
    const docs: Record<string, Record<string, unknown> | undefined> = { 'users/u/private/gmail': { refreshToken: 'gmail' }, 'users/u/private/calendar': { refreshToken: 'cal' }, 'users/u/jobs/a': toFirestore(job({ interviewAt: undefined })) };
    const { api, calls } = fakeApi();
    expect(await syncInterview(fakeDb(docs), 'u', 'a', 'save', () => api)).toMatchObject({ ok: false, code: 'no_date' });
    expect(await syncInterview(fakeDb(docs), 'u', 'missing', 'save', () => api)).toMatchObject({ ok: false, code: 'not_found' });
    expect(calls).toEqual([]);
    docs['users/u/jobs/a'] = toFirestore(job());
    const revoked = { ...api, insert: async () => Promise.reject(new Error('invalid_grant')) };
    expect(await syncInterview(fakeDb(docs), 'u', 'a', 'save', () => revoked)).toMatchObject({ ok: false, code: 'not_connected' });
    expect(docs['users/u/private/calendar']).toMatchObject({ needsReconnect: true });
    expect(docs['users/u/private/gmail']).toEqual({ refreshToken: 'gmail' });
  });
});

test('demo samples are renewed daily, except those the visitor edited', () => {
  const seeded = new Date('2026-12-20T02:00:00Z');
  const edited = { ...createSampleJobs(seeded.getTime())[1], status: 'Offer' as const, updatedAt: '2026-12-20T03:00:00.000Z' };
  const jobs = [createSampleJobs(seeded.getTime())[0], edited, job({ id: 'mine' })];
  expect(refreshSamples(jobs, sampleStamp(seeded), new Date('2026-12-20T09:00:00Z'))).toBeNull();
  const next = refreshSamples(jobs, sampleStamp(seeded), new Date('2026-12-26T02:00:00Z'))!;
  expect(next[0].interviewAt).toBe('2026-12-28T10:00');
  expect(next.slice(1)).toEqual(jobs.slice(1));
  // The edit also survives later renewals.
  const later = refreshSamples(next, sampleStamp(new Date('2026-12-26T02:00:00Z')), new Date('2026-12-28T02:00:00Z'))!;
  expect(later[0].interviewAt).toBe('2026-12-30T10:00');
  expect(later[1]).toEqual(edited);
  expect(refreshSamples(jobs, null, new Date('2026-12-20T09:00:00Z'))![1].status).not.toBe('Offer');
});
