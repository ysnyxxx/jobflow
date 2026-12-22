import type { Firestore } from 'firebase-admin/firestore';
import { fromUnknown, toFirestore } from '@/lib/jobCodec';
import { checkColumns, columnIssues, NO_STATUS_COLUMN, type ColumnIssue } from '@/lib/sheetColumns';
import { parseSheet, planSheetSync, type SheetSyncCounts } from '@/lib/sheetSync';
import type { JobApplication } from '@/types/job';
import { isAllowedEmail } from './auth';
import { paths } from './gmailSync';
import { fetchSheetValues, SheetsError } from './sheets';

/*
 * Server side of Google Sheets sync. Firestore layout (Admin SDK only):
 *   users/{uid}/private/sheets   last sync time, counts, error, column issues
 *   sheetConnections/{uid}       users to include in the daily cron (added on the first manual sync)
 */

export const sheetPaths = {
  status: (uid: string) => `users/${uid}/private/sheets`,
  connections: 'sheetConnections',
};

export interface SheetSyncStatus {
  lastSyncedAt?: string;
  lastResult?: SheetSyncCounts;
  lastError?: string | null;
  unmapped?: string[];
  /** Missing or unknown columns the user confirmed. */
  acceptedIssues?: string[];
  /** Column issues found by the last sync that the user has not confirmed. */
  unconfirmedIssues?: string[];
}

export type SheetSyncResult =
  | ({ ok: true; unmapped: string[] } & SheetSyncCounts)
  /** Nothing was changed: the columns need the user's confirmation first. */
  | { ok: false; error: string; needsConfirm?: ColumnIssue[] };

export async function readSheetStatus(db: Firestore, uid: string): Promise<SheetSyncStatus | null> {
  const snap = await db.doc(sheetPaths.status(uid)).get();
  return snap.exists ? (snap.data() as SheetSyncStatus) : null;
}

/**
 * Syncs one user's jobs from the Sheet. Pass `values` to reuse one read across users (cron).
 * Missing or unknown columns must be confirmed once. A manual sync asks and changes nothing until
 * then. The automatic sync cannot ask, so it runs and leaves a warning; if the Status column is
 * gone it adds no rows, because it could not tell which ones are marked Skip.
 */
export async function syncUserSheet(
  db: Firestore,
  uid: string,
  email: string,
  { values, confirmed = [], automatic = false }: { values?: string[][]; confirmed?: string[]; automatic?: boolean } = {},
): Promise<SheetSyncResult> {
  const statusRef = db.doc(sheetPaths.status(uid));
  const fail = async (error: string): Promise<SheetSyncResult> => {
    await statusRef.set({ lastError: error }, { merge: true });
    return { ok: false, error };
  };

  let grid: string[][];
  try {
    grid = values ?? (await fetchSheetValues());
  } catch (err) {
    return fail(err instanceof SheetsError ? err.message : 'Could not read the Sheet.');
  }

  const header = parseSheet(grid);
  const previous = await readSheetStatus(db, uid);
  const { unconfirmed, accepted } = checkColumns(columnIssues(header), previous?.acceptedIssues ?? [], confirmed);
  if (!automatic && !header.missingRequired.length && unconfirmed.length) {
    return { ok: false, error: 'Check the Sheet columns first.', needsConfirm: unconfirmed };
  }
  const addRows = !unconfirmed.includes(NO_STATUS_COLUMN);

  // Jobs are read and written in one transaction, so an edit made in the app meanwhile is kept.
  const jobsCol = db.collection(paths.jobs(uid));
  const now = new Date().toISOString();
  const plan = await db.runTransaction(async (tx) => {
    const jobs = (await tx.get(jobsCol)).docs.map((d) => fromUnknown(d.id, d.data())).filter((j): j is JobApplication => j !== null);
    const next = planSheetSync(jobs, grid, now, { addRows });
    if (!next.missingRequired.length) for (const job of [...next.created, ...next.updated]) tx.set(jobsCol.doc(job.id), toFirestore(job));
    return next;
  });
  if (plan.missingRequired.length) {
    return fail(`The Sheet needs a ${plan.missingRequired.map((f) => (f === 'company' ? '"Company"' : '"Role"')).join(' and a ')} column in its header row.`);
  }

  const status: SheetSyncStatus = { lastSyncedAt: now, lastResult: plan.counts, lastError: null, unmapped: plan.unmapped, acceptedIssues: accepted, unconfirmedIssues: unconfirmed };
  const batch = db.batch();
  batch.set(statusRef, toFirestore(status), { merge: true });
  batch.set(db.collection(sheetPaths.connections).doc(uid), { uid, email, since: now }, { merge: true });
  await batch.commit();
  return { ok: true, ...plan.counts, unmapped: plan.unmapped };
}

/** Cron: reads the Sheet once and syncs every user who has synced it before. */
export async function syncAllSheets(db: Firestore): Promise<{ users: number; results: Record<string, SheetSyncResult> }> {
  const users = await db.collection(sheetPaths.connections).get();
  const results: Record<string, SheetSyncResult> = {};
  if (users.empty) return { users: 0, results };
  let values: string[][] | undefined;
  try {
    values = await fetchSheetValues();
  } catch (err) {
    const error = err instanceof SheetsError ? err.message : 'Could not read the Sheet.';
    for (const doc of users.docs) {
      await db.doc(sheetPaths.status(doc.id)).set({ lastError: error }, { merge: true });
      results[doc.id] = { ok: false, error };
    }
    return { users: users.size, results };
  }
  for (const doc of users.docs) {
    const email = String(doc.get('email') ?? '');
    if (!isAllowedEmail(email)) {
      results[doc.id] = { ok: false, error: 'No longer on GEMINI_ALLOWED_EMAILS.' };
      continue;
    }
    try {
      results[doc.id] = await syncUserSheet(db, doc.id, email, { values, automatic: true });
    } catch (err) {
      console.error(`Sheets sync failed for ${doc.id}:`, err);
      results[doc.id] = { ok: false, error: 'Sync failed' };
    }
  }
  return { users: users.size, results };
}
