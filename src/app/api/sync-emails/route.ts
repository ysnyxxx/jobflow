import { connection } from 'next/server';
import { requireGmailUser } from '@/lib/server/auth';
import { serverError } from '@/lib/server/routeErrors';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { missingGmailSetup, notConfiguredResponse } from '@/lib/server/gmailSetup';
import { paths, syncUserGmail, type SyncCounts, type UserSyncResult } from '@/lib/server/gmailSync';

/*
 * Auto-Track Gmail sync.
 *   GET  — daily Vercel Cron (vercel.json). Vercel sends "Authorization: Bearer $CRON_SECRET".
 *          Syncs every connected user.
 *   POST — "Sync now" in the Sync Center, with the signed-in user's Firebase ID token.
 *          Syncs that user only.
 */

// Up to 20 emails, each possibly a Gemini call: allow more than the default function time.
export const maxDuration = 60;

export async function GET(request: Request) {
  await connection(); // per-request only: never prerender this route
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return Response.json({ ok: false, error: 'CRON_SECRET is not configured, so this endpoint is disabled.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

  const missing = missingGmailSetup();
  if (missing.length) return notConfiguredResponse(missing);

  const db = getAdminDb()!;
  let users: FirebaseFirestore.QuerySnapshot;
  try {
    users = await db.collection(paths.connections).get();
  } catch (err) {
    return serverError(err, 'Could not list Gmail connections');
  }
  const results: Record<string, UserSyncResult> = {};
  const total: SyncCounts = { checked: 0, updated: 0, pendingAdded: 0, skipped: 0 };
  for (const doc of users.docs) {
    try {
      const r = await syncUserGmail(db, doc.id);
      results[doc.id] = r;
      if (r.ok) for (const k of Object.keys(total) as (keyof SyncCounts)[]) total[k] += r[k];
    } catch (err) {
      console.error(`Gmail sync failed for ${doc.id}:`, err);
      results[doc.id] = { ok: false, error: 'Sync failed' };
    }
  }
  return Response.json({ ok: true, users: users.size, ...total, results });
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
