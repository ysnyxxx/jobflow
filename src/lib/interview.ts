import type { EmailInput, InterviewEvent, InterviewStatus, JobApplication } from '@/types/job';
import { TIME_ZONE, dayOf, normalizeDay } from './dates';
import { isGmailUrl, isSafeHttpUrl, resolveLink } from './emailLinks';

/*
 * Interview details from emails, and how they become a Google Calendar event. Pure functions, so
 * the browser (calendar link) and the server (Calendar API) build the same event.
 *
 * `job.interviewAt` stays the one place for the date: emails, the form and the Sheet all write it.
 * `job.interviewEvent` adds the rest. Read the two together with interviewFor().
 */

export const INTERVIEW_STATUSES: readonly InterviewStatus[] = ['confirmed', 'proposed', 'rescheduled', 'cancelled'];

const DEFAULT_MINUTES = 60;

/** Zones emails often write as an abbreviation. IST is India here; CST is left out as ambiguous. */
const ZONE_NAMES: Record<string, string> = { MYT: TIME_ZONE, IST: 'Asia/Kolkata', 'INDIA STANDARD TIME': 'Asia/Kolkata', 'SINGAPORE TIME': 'Asia/Singapore', 'SINGAPORE STANDARD TIME': 'Asia/Singapore', SGT: 'Asia/Singapore', HKT: 'Asia/Hong_Kong', PHT: 'Asia/Manila', WIB: 'Asia/Jakarta', ICT: 'Asia/Bangkok', JST: 'Asia/Tokyo', KST: 'Asia/Seoul', UTC: 'UTC', GMT: 'UTC' };

/** An IANA zone, or an offset such as "+05:30". Anything unknown is the default zone. */
export function normalizeTimeZone(value: unknown): string {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return TIME_ZONE;
  const named = ZONE_NAMES[v.toUpperCase()];
  if (named) return named;
  const offset = v.match(/^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?([0-5]\d))?$/i);
  if (offset && +offset[2] <= 14) {
    const zone = `${offset[1]}${offset[2].padStart(2, '0')}:${offset[3] ?? '00'}`;
    return zone === '+08:00' ? TIME_ZONE : zone;
  }
  if (!v.includes('/')) return TIME_ZONE;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: v }).resolvedOptions().timeZone;
  } catch {
    return TIME_ZONE;
  }
}

const isOffset = (zone: string) => /^[+-]/.test(zone);

/** "9:05" → "09:05"; anything that is not a 24-hour time is null. */
export function normalizeTime(value: unknown): string | null {
  const m = typeof value === 'string' ? value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/) : null;
  return m && +m[1] < 24 && +m[2] < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

const toMinutes = (time: string) => +time.slice(0, 2) * 60 + +time.slice(3);

function addMinutes(time: string, minutes: number): string {
  const t = (toMinutes(time) + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Length in minutes. An end before the start is on the next day. */
const duration = (start: string, end: string) => (toMinutes(end) - toMinutes(start) + 1440) % 1440 || DEFAULT_MINUTES;

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

const text = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Validates the parser's answer. The link is looked up by number, so it is always one from the email. */
export function buildInterviewEvent(email: Pick<EmailInput, 'links' | 'gmailUrl'>, raw: unknown): InterviewEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const date = normalizeDay(text(r.date, 20)) ?? null;
  const startTime = date ? normalizeTime(r.startTime) : null;
  const status = INTERVIEW_STATUSES.find((s) => s === r.status) ?? (date ? 'confirmed' : null);
  if (!status) return null;
  return {
    date,
    startTime,
    endTime: startTime ? (normalizeTime(r.endTime) ?? addMinutes(startTime, DEFAULT_MINUTES)) : null,
    timezone: normalizeTimeZone(r.timezone),
    meetingUrl: resolveLink(email.links ?? [], r.meetingLinkId),
    location: text(r.location),
    round: text(r.round, 80),
    interviewer: text(r.interviewer, 120),
    status,
    gmailUrl: email.gmailUrl ?? null,
  };
}

/** "2026-12-28T14:30", "2026-12-28", or undefined when there is no (valid) date any more. */
export function whenOf(e: Pick<InterviewEvent, 'date' | 'startTime' | 'status'>): string | undefined {
  if (!e.date || e.status === 'cancelled') return undefined;
  return e.startTime ? `${e.date}T${e.startTime}` : e.date;
}

export function interviewEventFromUnknown(value: unknown): InterviewEvent | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const status = INTERVIEW_STATUSES.find((s) => s === v.status);
  if (!status) return undefined;
  const link = text(v.calendarHtmlLink, 2000);
  return {
    date: normalizeDay(text(v.date)) ?? null,
    startTime: normalizeTime(v.startTime),
    endTime: normalizeTime(v.endTime),
    timezone: normalizeTimeZone(v.timezone),
    meetingUrl: isSafeHttpUrl(v.meetingUrl) ? v.meetingUrl : null,
    location: text(v.location),
    round: text(v.round),
    interviewer: text(v.interviewer),
    status,
    gmailUrl: isGmailUrl(v.gmailUrl) ? v.gmailUrl : null,
    calendarEventId: text(v.calendarEventId, 1024),
    calendarHtmlLink: link && /^https:\/\/(?:www|calendar)\.google\.com\//.test(link) ? link : null,
    syncedAt: text(v.syncedAt),
    syncedVersion: text(v.syncedVersion, 4000),
  };
}

/**
 * The job's interview as it stands now: the stored details with the date from `interviewAt`, which
 * the user or the Sheet may have changed since. Also covers interviews that only have a date.
 */
export function interviewFor(job: Pick<JobApplication, 'status' | 'interviewAt' | 'interviewEvent'>): InterviewEvent | null {
  const stored = job.interviewEvent;
  if (job.status !== 'Interview' && !stored?.calendarEventId) return null;
  if (!job.interviewAt) {
    if (!stored || stored.status === 'cancelled') return stored ?? null;
    return { ...stored, date: null, startTime: null, endTime: null };
  }
  const date = job.interviewAt.slice(0, 10);
  const startTime = normalizeTime(job.interviewAt.slice(11));
  if (!stored) {
    return { date, startTime, endTime: startTime && addMinutes(startTime, DEFAULT_MINUTES), timezone: TIME_ZONE, meetingUrl: null, location: null, round: null, interviewer: null, status: 'confirmed', gmailUrl: null };
  }
  const length = stored.startTime && stored.endTime ? duration(stored.startTime, stored.endTime) : DEFAULT_MINUTES;
  // A date entered after a cancellation is a new booking.
  const status = stored.status === 'cancelled' ? 'rescheduled' : stored.status;
  return { ...stored, date, startTime, endTime: startTime && addMinutes(startTime, length), status };
}

const calendarFields = ({ calendarEventId, calendarHtmlLink, syncedAt, syncedVersion }: InterviewEvent) => ({ calendarEventId, calendarHtmlLink, syncedAt, syncedVersion });

/**
 * Applies a newer email to the interview already known. The Calendar event is carried over only
 * while it is the same interview, so a second round never overwrites the first one's event.
 */
export function mergeInterviewEvent(old: InterviewEvent | null | undefined, next: InterviewEvent, now: string): InterviewEvent {
  if (!old) return next;
  const gmailUrl = next.gmailUrl ?? old.gmailUrl;
  if (next.status === 'cancelled') return { ...old, status: 'cancelled', gmailUrl };
  const upcoming = !old.date || old.date >= (dayOf(now) ?? '');
  // "Which day suits you?", or a reminder without the date, does not undo a date that is already set.
  if (!next.date && next.status !== 'rescheduled' && old.date && upcoming && old.status !== 'cancelled') {
    return { ...old, meetingUrl: old.meetingUrl ?? next.meetingUrl, location: old.location ?? next.location, round: old.round ?? next.round, interviewer: old.interviewer ?? next.interviewer, gmailUrl: old.gmailUrl ?? next.gmailUrl };
  }
  const roundChanged = Boolean(old.round && next.round && old.round.toLowerCase() !== next.round.toLowerCase());
  const sameTime = old.date !== null && old.date === next.date && old.startTime === next.startTime;
  if (next.status !== 'rescheduled' && !sameTime && (roundChanged || !upcoming)) return next;
  return {
    ...next,
    meetingUrl: next.meetingUrl ?? old.meetingUrl,
    location: next.location ?? old.location,
    round: next.round ?? old.round,
    interviewer: next.interviewer ?? old.interviewer,
    gmailUrl,
    ...calendarFields(old),
  };
}

/** Undoing an email's change: the old details return, but an event already in Calendar is not forgotten. */
export function restoreInterviewEvent(current: InterviewEvent | undefined, before: InterviewEvent | undefined): InterviewEvent | undefined {
  if (!current?.calendarEventId) return before;
  return before ? { ...before, ...calendarFields(current) } : { ...current, status: 'cancelled' };
}

// ---------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------

type CalendarJob = Pick<JobApplication, 'company' | 'role' | 'lastEventSummary'>;

/** Title, place and notes, shared by the calendar link and the Calendar API. */
export function calendarText(job: CalendarJob, e: InterviewEvent): { title: string; location: string; details: string } {
  return {
    title: `[Interview] ${job.company} — ${job.role}${e.round ? ` (${e.round})` : ''}`,
    location: e.meetingUrl ?? e.location ?? '',
    details: [
      e.interviewer && `Interviewer: ${e.interviewer}`,
      e.meetingUrl && `Join: ${e.meetingUrl}`,
      e.meetingUrl && e.location && `Location: ${e.location}`,
      job.lastEventSummary,
      e.gmailUrl && `Email: ${e.gmailUrl}`,
      'Added from JobFlow',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/** Start and end as local times. `endDate` is the next day for all-day events and those past midnight. */
export function eventTimes(e: InterviewEvent): { date: string; endDate: string; start: string | null; end: string | null } | null {
  if (!e.date) return null;
  if (!e.startTime) return { date: e.date, endDate: nextDay(e.date), start: null, end: null };
  const end = e.endTime ?? addMinutes(e.startTime, DEFAULT_MINUTES);
  return { date: e.date, endDate: toMinutes(end) <= toMinutes(e.startTime) ? nextDay(e.date) : e.date, start: e.startTime, end };
}

/** A pre-filled "new event" page. It needs no permission: the user saves the event in Google Calendar. */
export function buildGoogleCalendarUrl(job: CalendarJob, e: InterviewEvent): string | null {
  const t = eventTimes(e);
  if (!t) return null;
  const compact = (s: string) => s.replace(/[-:]/g, '');
  // Calendar links take zone names only, so a bare offset is converted to UTC.
  const utc = (day: string, time: string) => `${compact(new Date(`${day}T${time}:00${e.timezone}`).toISOString().slice(0, 19))}Z`;
  const local = (day: string, time: string) => `${compact(day)}T${compact(time)}00`;
  const stamp = isOffset(e.timezone) ? utc : local;
  const dates = t.start && t.end ? `${stamp(t.date, t.start)}/${stamp(t.endDate, t.end)}` : `${compact(t.date)}/${compact(t.endDate)}`;
  const { title, location, details } = calendarText(job, e);
  const params = new URLSearchParams({ action: 'TEMPLATE', text: title, dates, details });
  if (location) params.set('location', location);
  if (!isOffset(e.timezone)) params.set('ctz', e.timezone);
  return `https://calendar.google.com/calendar/render?${params}`;
}

/** The event for the Calendar API. A proposed time is saved as tentative. */
export function calendarEventBody(job: CalendarJob, e: InterviewEvent) {
  const t = eventTimes(e);
  if (!t) return null;
  const at = (day: string, time: string | null) =>
    !time
      ? { date: day, dateTime: null, timeZone: null }
      : isOffset(e.timezone)
        ? { date: null, dateTime: `${day}T${time}:00${e.timezone}`, timeZone: null }
        : { date: null, dateTime: `${day}T${time}:00`, timeZone: e.timezone };
  const { title, location, details } = calendarText(job, e);
  return { summary: title, location, description: details, start: at(t.date, t.start), end: at(t.endDate, t.end), status: e.status === 'proposed' ? 'tentative' : 'confirmed' };
}

/** What the Calendar event was built from, to notice later changes. */
export function calendarVersion(e: InterviewEvent): string {
  return JSON.stringify([e.date, e.startTime, e.endTime, e.timezone, e.meetingUrl, e.location, e.round, e.interviewer, e.status === 'proposed', e.status === 'cancelled']);
}

export type CalendarState = 'none' | 'synced' | 'outdated';

export function calendarState(e: InterviewEvent): CalendarState {
  if (!e.calendarEventId) return 'none';
  return e.syncedVersion === calendarVersion(e) ? 'synced' : 'outdated';
}
