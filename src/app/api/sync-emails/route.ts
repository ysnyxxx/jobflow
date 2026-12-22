import { connection } from 'next/server';
import { requireGmailUser } from '@/lib/server/auth';
import { serverError } from '@/lib/server/routeErrors';
import { syncAllSheets } from '@/lib/server/sheetSyncServer';
import { missingSheetsSetup } from '@/lib/server/sheets';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { missingGmailSetup, notConfiguredResponse } from '@/lib/server/gmailSetup';
import { DEFAULT_TIME_BUDGET_MS, paths, syncUserGmail, type UserSyncResult } from '@/lib/server/gmailSync';

/*
 * Auto-Track Gmail sync.
 *   GET  — daily Vercel Cron (vercel.json). Vercel sends "Authorization: Bearer $CRON_SECRET".
 *          Syncs Google Sheets first (when configured), so new jobs and scores are in place,
 *          then every connected Gmail user.
 *   POST — "Sync now" in the Sync Center, with the signed-in user's Firebase ID token.
 *          Syncs that user only.
 */

// Several paced Gemini calls: allow more than the default function time.
export const maxDuration = 60;

export async function GET(request: Request) {
  const started = Date.now();
  await connection(); // per-request only: never prerender this route
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return Response.json({ ok: false, error: 'CRON_SECRET is not configured, so this endpoint is disabled.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

  const missing = missingGmailSetup();
  const sheetsMissing = missingSheetsSetup();
  if (missing.length && sheetsMissing.length) return notConfiguredResponse(missing);

  const db = getAdminDb()!;
  let sheets: Awaited<ReturnType<typeof syncAllSheets>> | { skipped: string } = { skipped: 'Google Sheets sync is not configured.' };
  if (!sheetsMissing.length) {
    try {
      sheets = await syncAllSheets(db);
    } catch (err) {
      console.error('Google Sheets cron sync failed:', err);
      sheets = { skipped: 'Google Sheets sync failed; see the server logs.' };
    }
  }
  if (missing.length) return Response.json({ ok: true, sheets, gmail: { skipped: 'Gmail sync is not configured.', missing } });

  let users: FirebaseFirestore.QuerySnapshot;
  try {
    users = await db.collection(paths.connections).get();
  } catch (err) {
    return serverError(err, 'Could not list Gmail connections');
  }
  const results: Record<string, UserSyncResult> = {};
  const total = { checked: 0, updated: 0, pendingAdded: 0, filtered: 0, deferred: 0, failed: 0 };
  for (const doc of users.docs) {
    try {
      // The Sheet sync above and earlier users already used part of this request's time.
      const r = await syncUserGmail(db, doc.id, undefined, { timeBudgetMs: started + DEFAULT_TIME_BUDGET_MS - Date.now() });
      results[doc.id] = r;
      if (r.ok) for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k] ?? 0;
    } catch (err) {
      console.error(`Gmail sync failed for ${doc.id}:`, err);
      results[doc.id] = { ok: false, error: 'Sync failed' };
    }
  }
  return Response.json({ ok: true, users: users.size, ...total, results, sheets });
}

export async function POST(request: Request) {
  const missing = missingGmailSetup();
  if (missing.length) return notConfiguredResponse(missing);
  const auth = await requireGmailUser(request);
  if (!auth.ok) return auth.response;

  try {
    const r = await syncUserGmail(getAdminDb()!, auth.user.uid);
    return Response.json(r, { status: r.ok ? 200 : r.needsReconnect ? 409 : 400 });
  } catch (err) {
    return serverError(err, 'Gmail sync failed');
  }
}
