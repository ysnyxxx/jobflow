import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { calendarEventBody, calendarVersion, interviewFor } from '@/lib/interview';
import { fromUnknown, toFirestore } from '@/lib/jobCodec';
import type { InterviewEvent } from '@/types/job';
import { createOAuthClient, isInvalidGrant } from './gmail';
import { paths } from './gmailSync';

/*
 * Adds a job's interview to the user's Google Calendar, only when they click. Calendar access is a
 * separate consent with its own token (users/{uid}/private/calendar), so connecting, losing or
 * removing it never touches the Gmail token.
 */

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const EMAIL_SCOPE = 'https://www.googleapis.com/auth/userinfo.email';
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export const calendarPath = (uid: string) => `users/${uid}/private/calendar`;

export interface CalendarConnection {
  refreshToken: string;
  connectedEmail: string;
  connectedAt: string;
  needsReconnect?: boolean;
}

export async function readCalendarConnection(db: Firestore, uid: string): Promise<CalendarConnection | null> {
  const data = (await db.doc(calendarPath(uid)).get()).data();
  return data && typeof data.refreshToken === 'string' ? (data as CalendarConnection) : null;
}

export function calendarAuthUrl(state: string, loginHint?: string | null): string {
  return createOAuthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [CALENDAR_SCOPE, EMAIL_SCOPE],
    include_granted_scopes: false,
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
}

/** `granted` is false when the user left the Calendar box unticked on Google's page. */
export async function exchangeCalendarCode(code: string): Promise<{ refreshToken: string; email: string; granted: boolean }> {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token || !tokens.access_token) throw new Error('Google returned no refresh token.');
  const info = await client.getTokenInfo(tokens.access_token);
  if (!info.email) throw new Error('Could not read the Google account address.');
  return { refreshToken: tokens.refresh_token, email: info.email, granted: info.scopes.includes(CALENDAR_SCOPE) };
}

// ---------------------------------------------------------------------------
// Calendar API
// ---------------------------------------------------------------------------

export type EventBody = NonNullable<ReturnType<typeof calendarEventBody>>;

/** The three calls JobFlow makes. Errors carry `response.status`, as thrown by google-auth-library. */
export interface CalendarApi {
  insert(id: string, body: EventBody): Promise<{ id: string; htmlLink?: string }>;
  patch(id: string, body: EventBody): Promise<{ id: string; htmlLink?: string }>;
  remove(id: string): Promise<void>;
}

export function googleCalendarApi(refreshToken: string): CalendarApi {
  const client = createOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });
  const send = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, data?: object) =>
    (await client.request<{ id: string; htmlLink?: string }>({ url: `${EVENTS_URL}${path}`, method, data, timeout: 15_000 })).data;
  return {
    // null clears a field in a PATCH (an all-day event that gets a time), and has no meaning in an insert.
    insert: (id, body) => send('POST', '', JSON.parse(JSON.stringify({ id, ...body }, (_, v) => v ?? undefined))),
    patch: (id, body) => send('PATCH', `/${encodeURIComponent(id)}`, body),
    remove: async (id) => void (await send('DELETE', `/${encodeURIComponent(id)}`)),
  };
}

const httpStatus = (err: unknown) => (err as { response?: { status?: number } })?.response?.status;
const isGone = (err: unknown) => httpStatus(err) === 404 || httpStatus(err) === 410;

/**
 * Updates the known event, or creates it. The new id is derived from the interview, so a second
 * click, or a retry after a lost answer, finds the first event instead of adding another.
 */
export async function upsertEvent(api: CalendarApi, knownId: string | null | undefined, newId: string, body: EventBody) {
  if (knownId) {
    try {
      return await api.patch(knownId, body);
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  }
  try {
    return await api.insert(newId, body);
  } catch (err) {
    if (httpStatus(err) !== 409) throw err;
    // The id is taken: created earlier, or deleted since. "confirmed" in the body brings it back.
    return api.patch(newId, body);
  }
}

/** Calendar ids allow only 0-9 and a-v, so a hex hash fits. */
export function eventIdFor(uid: string, jobId: string, e: Pick<InterviewEvent, 'date' | 'startTime'>): string {
  return createHash('sha256').update(JSON.stringify([uid, jobId, e.date, e.startTime])).digest('hex').slice(0, 40);
}

export type CalendarErrorCode = 'not_connected' | 'not_found' | 'no_date' | 'api_disabled' | 'failed';
export type CalendarSyncResult = { ok: true; interviewEvent: InterviewEvent } | { ok: false; code: CalendarErrorCode; error: string };

const fail = (code: CalendarErrorCode, error: string): CalendarSyncResult => ({ ok: false, code, error });

export async function syncInterview(
  db: Firestore,
  uid: string,
  jobId: string,
  action: 'save' | 'remove',
  makeApi: (refreshToken: string) => CalendarApi = googleCalendarApi,
): Promise<CalendarSyncResult> {
  const conn = await readCalendarConnection(db, uid);
  if (!conn || conn.needsReconnect) return fail('not_connected', 'Google Calendar is not connected.');

  const ref = db.collection(paths.jobs(uid)).doc(jobId);
  const read = (data: FirebaseFirestore.DocumentData | undefined) => (data ? fromUnknown(jobId, data) : null);
  const job = read((await ref.get()).data());
  const event = job && interviewFor(job);
  if (!job || !event) return fail('not_found', 'This job has no interview.');

  let saved: Pick<InterviewEvent, 'calendarEventId' | 'calendarHtmlLink' | 'syncedAt' | 'syncedVersion'>;
  try {
    const api = makeApi(conn.refreshToken);
    if (action === 'remove') {
      if (event.calendarEventId) await api.remove(event.calendarEventId).catch((err) => (isGone(err) ? undefined : Promise.reject(err)));
      saved = { calendarEventId: null, calendarHtmlLink: null, syncedAt: null, syncedVersion: null };
    } else {
      const body = event.status === 'cancelled' ? null : calendarEventBody(job, event);
      if (!body) return fail('no_date', 'Add the interview date first.');
      const result = await upsertEvent(api, event.calendarEventId, eventIdFor(uid, jobId, event), body);
      saved = { calendarEventId: result.id, calendarHtmlLink: result.htmlLink ?? null, syncedAt: new Date().toISOString(), syncedVersion: calendarVersion(event) };
    }
  } catch (err) {
    if (isInvalidGrant(err) || httpStatus(err) === 401) {
      await db.doc(calendarPath(uid)).set({ needsReconnect: true }, { merge: true });
      return fail('not_connected', 'Google Calendar access expired or was removed. Connect it again.');
    }
    const detail = JSON.stringify((err as { response?: { data?: unknown } })?.response?.data ?? '');
    console.error('Calendar request failed:', httpStatus(err) ?? (err instanceof Error ? err.message : err));
    if (httpStatus(err) === 403 && /accessNotConfigured|SERVICE_DISABLED/.test(detail)) {
      return fail('api_disabled', 'The Google Calendar API is turned off. Enable it in Google Cloud Console, then try again.');
    }
    return fail('failed', 'Google Calendar did not accept the change. Try again.');
  }

  // Only the interview field is written, on top of what an email or an edit may have changed meanwhile.
  return db.runTransaction(async (tx) => {
    const latest = read((await tx.get(ref)).data());
    const interviewEvent = { ...((latest && interviewFor(latest)) ?? event), ...saved };
    if (latest) tx.update(ref, { interviewEvent: toFirestore(interviewEvent) });
    return { ok: true as const, interviewEvent };
  });
}
