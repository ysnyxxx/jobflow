/** Browser helpers for the Gmail Auto-Sync card. All calls carry the Firebase ID token. */

import type { SyncCounts } from './syncCounts';

export interface GmailStatusResponse {
  configured: boolean;
  allowed: boolean;
  connected: boolean;
  missing?: string[];
  email?: string;
  connectedAt?: string;
  lastSyncedAt?: string | null;
  lastResult?: SyncCounts | null;
  lastError?: string | null;
  needsReconnect?: boolean;
}

export type GmailSyncResponse = ({ ok: true } & SyncCounts) | { ok: false; error: string; needsReconnect?: boolean; missing?: string[] };

export async function callApi<T>(path: string, method: 'GET' | 'POST', idToken: string, body?: object): Promise<T> {
  const res = await fetch(path, { method, headers: { authorization: `Bearer ${idToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body), cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export const gmailApi = {
  status: (t: string) => callApi<GmailStatusResponse>('/api/gmail/status', 'GET', t),
  connect: (t: string) => callApi<{ url: string }>('/api/gmail/connect', 'POST', t),
  disconnect: (t: string) => callApi<{ ok: boolean }>('/api/gmail/disconnect', 'POST', t),
  sync: (t: string) => callApi<GmailSyncResponse>('/api/sync-emails', 'POST', t),
};

/** Messages for /sync?gmail=<result> after the OAuth redirect. */
export const CALLBACK_MESSAGES: Record<string, { text: string; kind: 'success' | 'error' | 'info' }> = {
  connected: { text: 'Gmail connected. Run "Sync now" or wait for the daily sync.', kind: 'success' },
  denied: { text: 'Gmail connection was cancelled.', kind: 'info' },
  not_allowed: { text: 'That Gmail account is not on the allowed list, so it was not connected.', kind: 'error' },
  expired: { text: 'The connection link expired. Try Connect Gmail again.', kind: 'error' },
  invalid: { text: 'Invalid response from Google. Try Connect Gmail again.', kind: 'error' },
  failed: { text: 'Google did not return access. Try Connect Gmail again.', kind: 'error' },
  not_configured: { text: 'Gmail sync is not configured on this server.', kind: 'error' },
  server_error: { text: 'The server could not save the Gmail connection. Check the Firebase service account permissions.', kind: 'error' },
};
