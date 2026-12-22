import { connection } from 'next/server';
import { allowedEmails, isAllowedEmail } from '@/lib/server/auth';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { userFromRequest } from '@/lib/server/firebaseToken';
import { serverError } from '@/lib/server/routeErrors';
import { readSheetStatus } from '@/lib/server/sheetSyncServer';
import { missingSheetsSetup, serviceAccountEmail, sheetId, sheetRange } from '@/lib/server/sheets';
import type { SheetsStatusResponse } from '@/lib/sheetsClient';

/** Google Sheets sync status for the Sync Center card. */
export async function GET(request: Request) {
  await connection(); // per-request only: never prerender this route
  try {
    return await handle(request);
  } catch (err) {
    return serverError(err, 'Could not read the Google Sheets sync status');
  }
}

async function handle(request: Request): Promise<Response> {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });

  const allowed = allowedEmails().length > 0 && isAllowedEmail(user.email);
  const missing = missingSheetsSetup();
  const base: SheetsStatusResponse = { configured: missing.length === 0, allowed };
  // Only allowed users learn the setup details.
  if (!allowed) return Response.json(base);
  if (missing.length) return Response.json({ ...base, missing, serviceAccount: serviceAccountEmail() });

  const status = await readSheetStatus(getAdminDb()!, user.uid);
  return Response.json({
    ...base,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId())}/edit`,
    range: sheetRange(),
    serviceAccount: serviceAccountEmail(),
    lastSyncedAt: status?.lastSyncedAt ?? null,
    lastResult: status?.lastResult ?? null,
    lastError: status?.lastError ?? null,
    unmapped: status?.unmapped ?? [],
    unconfirmedIssues: status?.unconfirmedIssues ?? [],
  } satisfies SheetsStatusResponse);
}
