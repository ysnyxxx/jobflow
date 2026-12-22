import type { SheetSyncCounts } from './sheetSync';

/** Browser side of /api/sync-sheets. Types are shared with the routes. */

export interface SheetsStatusResponse {
  configured: boolean;
  allowed: boolean;
  /** Only for allowed users. */
  missing?: string[];
  sheetUrl?: string;
  range?: string;
  /** The email to share the Sheet with. */
  serviceAccount?: string | null;
  lastSyncedAt?: string | null;
  lastResult?: SheetSyncCounts | null;
  lastError?: string | null;
  unmapped?: string[];
  /** Column problems the last sync found that were not confirmed yet. */
  unconfirmedIssues?: string[];
}

export type SheetsSyncResponse = ({ ok: true; unmapped: string[] } & SheetSyncCounts) | { ok: false; error: string; missing?: string[]; needsConfirm?: string[] };

async function call<T>(path: string, token: string, method: 'GET' | 'POST', body?: object): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export const sheetsApi = {
  status: (token: string) => call<SheetsStatusResponse>('/api/sync-sheets/status', token, 'GET'),
  /** `confirmed`: column issues the user accepted in the dialog. */
  sync: (token: string, confirmed: string[] = []) => call<SheetsSyncResponse>('/api/sync-sheets', token, 'POST', { confirmed }),
};

export function sheetsSummary(c: SheetSyncCounts): string {
  return `${c.added} added · ${c.updated} updated · ${c.unchanged} unchanged${c.skipped ? ` · ${c.skipped} skipped` : ''}${c.held ? ` · ${c.held} new row${c.held === 1 ? '' : 's'} not added` : ''}`;
}
