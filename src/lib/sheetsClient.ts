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
}

export type SheetsSyncResponse = ({ ok: true; unmapped: string[] } & SheetSyncCounts) | { ok: false; error: string; missing?: string[] };

async function call<T>(path: string, token: string, method: 'GET' | 'POST'): Promise<T> {
  const res = await fetch(path, { method, headers: { authorization: `Bearer ${token}` } });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export const sheetsApi = {
  status: (token: string) => call<SheetsStatusResponse>('/api/sync-sheets/status', token, 'GET'),
  sync: (token: string) => call<SheetsSyncResponse>('/api/sync-sheets', token, 'POST'),
};

export function sheetsSummary(c: SheetSyncCounts): string {
  return `${c.added} added · ${c.updated} updated · ${c.unchanged} unchanged${c.skipped ? ` · ${c.skipped} skipped` : ''}`;
}
