import { connection } from 'next/server';
import { requireGmailUser } from '@/lib/server/auth';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { serverError } from '@/lib/server/routeErrors';
import { syncAllSheets, syncUserSheet } from '@/lib/server/sheetSyncServer';
import { missingSheetsSetup } from '@/lib/server/sheets';

/*
 * Google Sheets → JobFlow sync.
 *   GET  — cron (Authorization: Bearer $CRON_SECRET). The daily /api/sync-emails cron also runs
 *          this before Gmail. Syncs every user who has pressed "Sync Sheets now" once.
 *   POST — "Sync Sheets now" in the Sync Center, with the signed-in user's Firebase ID token.
 *          Answers 409 with `needsConfirm` when columns are missing or unknown; send them back as
 *          `{ confirmed: [...] }` to go ahead.
 */

export const maxDuration = 60;

function notConfigured(missing: string[]): Response {
  return Response.json({ ok: false, configured: false, error: 'Google Sheets sync is not configured on this server.', missing }, { status: 503 });
}

export async function GET(request: Request) {
  await connection(); // per-request only: never prerender this route
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return Response.json({ ok: false, error: 'CRON_SECRET is not configured, so this endpoint is disabled.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  const missing = missingSheetsSetup();
  if (missing.length) return notConfigured(missing);
  try {
    return Response.json({ ok: true, ...(await syncAllSheets(getAdminDb()!)) });
  } catch (err) {
    return serverError(err, 'Google Sheets sync failed');
  }
}

export async function POST(request: Request) {
  const missing = missingSheetsSetup();
  if (missing.length) return notConfigured(missing);
  const auth = await requireGmailUser(request, 'Google Sheets sync');
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json().catch(() => null)) as { confirmed?: unknown } | null;
    const confirmed = Array.isArray(body?.confirmed) ? body.confirmed.filter((c): c is string => typeof c === 'string') : [];
    const r = await syncUserSheet(getAdminDb()!, auth.user.uid, auth.user.email ?? '', { confirmed });
    return Response.json(r, { status: r.ok ? 200 : r.needsConfirm ? 409 : 400 });
  } catch (err) {
    return serverError(err, 'Google Sheets sync failed');
  }
}
