/** Browser helpers for the Gmail Auto-Sync card. All calls carry the Firebase ID token. */

export interface GmailSyncCounts {
  checked: number;
  updated: number;
  pendingAdded: number;
  skipped: number;
  /** Left for the next sync (Gemini rate limit). Missing in results saved before this was added. */
  deferred?: number;
}

export interface GmailStatusResponse {
  configured: boolean;
  allowed: boolean;
  connected: boolean;
  missing?: string[];
  email?: string;
  connectedAt?: string;
  lastSyncedAt?: string | null;
  lastResult?: GmailSyncCounts | null;
  lastError?: string | null;
  needsReconnect?: boolean;
}

export type GmailSyncResponse = ({ ok: true } & GmailSyncCounts) | { ok: false; error: string; needsReconnect?: boolean; missing?: string[] };

async function call<T>(path: string, method: 'GET' | 'POST', idToken: string): Promise<T> {
  const res = await fetch(path, { method, headers: { authorization: `Bearer ${idToken}` }, cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export const gmailApi = {
  status: (t: string) => call<GmailStatusResponse>('/api/gmail/status', 'GET', t),
  connect: (t: string) => call<{ url: string }>('/api/gmail/connect', 'POST', t),
  disconnect: (t: string) => call<{ ok: boolean }>('/api/gmail/disconnect', 'POST', t),
  sync: (t: string) => call<GmailSyncResponse>('/api/sync-emails', 'POST', t),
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
