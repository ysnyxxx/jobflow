/** Browser helpers for Google Calendar. All calls carry the Firebase ID token. */

import type { InterviewEvent } from '@/types/job';
import { callApi } from './gmailClient';

export interface CalendarStatusResponse {
  /** Set up on this server, and this account may use it. */
  available: boolean;
  connected: boolean;
  needsReconnect: boolean;
  email: string | null;
}

export type CalendarSyncResponse = { ok: true; interviewEvent: InterviewEvent } | { ok: false; code?: string; error: string };

export const calendarApi = {
  status: (t: string) => callApi<CalendarStatusResponse>('/api/calendar/status', 'GET', t),
  connect: (t: string) => callApi<{ url: string }>('/api/calendar/connect', 'POST', t),
  disconnect: (t: string) => callApi<{ ok: boolean; error?: string }>('/api/calendar/disconnect', 'POST', t),
  sync: (t: string, jobId: string, action: 'save' | 'remove') => callApi<CalendarSyncResponse>('/api/calendar/sync', 'POST', t, { jobId, action }),
};

/** Messages for /sync?calendar=<result> after the OAuth redirect. */
export const CALENDAR_MESSAGES: Record<string, { text: string; kind: 'success' | 'error' | 'info' }> = {
  connected: { text: 'Google Calendar connected. Use “Add to Calendar” on an interview.', kind: 'success' },
  denied: { text: 'Calendar connection was cancelled. Gmail sync is not affected.', kind: 'info' },
  no_scope: { text: 'Calendar access was not ticked on Google’s page. Connect again and tick it.', kind: 'error' },
  not_allowed: { text: 'That Google account is not on the allowed list, so it was not connected.', kind: 'error' },
  expired: { text: 'The connection link expired. Try Connect Calendar again.', kind: 'error' },
  invalid: { text: 'Invalid response from Google. Try Connect Calendar again.', kind: 'error' },
  failed: { text: 'Google did not return access. Try Connect Calendar again.', kind: 'error' },
  not_configured: { text: 'Google access is not configured on this server.', kind: 'error' },
  server_error: { text: 'The server could not save the Calendar connection.', kind: 'error' },
};
