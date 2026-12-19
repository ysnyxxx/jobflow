import type { Firestore } from 'firebase-admin/firestore';
import { fromUnknown, toFirestore } from '@/lib/jobCodec';
import { planSheetSync, type SheetSyncCounts } from '@/lib/sheetSync';
import type { JobApplication } from '@/types/job';
import { isAllowedEmail } from './auth';
import { paths } from './gmailSync';
import { fetchSheetValues, SheetsError } from './sheets';

/*
 * Server side of Google Sheets sync. Firestore layout (Admin SDK only):
 *   users/{uid}/private/sheets   last sync time, counts, error, unmatched column names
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
}

export type SheetSyncResult = ({ ok: true; unmapped: string[] } & SheetSyncCounts) | { ok: false; error: string };

const BATCH_LIMIT = 450;

export async function readSheetStatus(db: Firestore, uid: string): Promise<SheetSyncStatus | null> {
  const snap = await db.doc(sheetPaths.status(uid)).get();
  return snap.exists ? (snap.data() as SheetSyncStatus) : null;
}

/** Syncs one user's jobs from the Sheet. Pass `values` to reuse one read across users (cron). */
export async function syncUserSheet(db: Firestore, uid: string, email: string, values?: string[][]): Promise<SheetSyncResult> {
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

  const jobSnap = await db.collection(paths.jobs(uid)).get();
  const jobs = jobSnap.docs.map((d) => fromUnknown(d.id, d.data())).filter((j): j is JobApplication => j !== null);
  const now = new Date().toISOString();
  const plan = planSheetSync(jobs, grid, now);
  if (plan.missingRequired.length) {
    return fail(`The Sheet needs a ${plan.missingRequired.map((f) => (f === 'company' ? '"Company"' : '"Role"')).join(' and a ')} column in its header row.`);
  }

  const writes = [...plan.created, ...plan.updated];
  for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const job of writes.slice(i, i + BATCH_LIMIT)) batch.set(db.collection(paths.jobs(uid)).doc(job.id), toFirestore(job));
    await batch.commit();
  }
  const status: SheetSyncStatus = { lastSyncedAt: now, lastResult: plan.counts, lastError: null, unmapped: plan.unmapped };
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
      results[doc.id] = await syncUserSheet(db, doc.id, email, values);
    } catch (err) {
      console.error(`Sheets sync failed for ${doc.id}:`, err);
      results[doc.id] = { ok: false, error: 'Sync failed' };
    }
  }
  return { users: users.size, results };
}
