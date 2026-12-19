import { connection } from 'next/server';
import { allowedEmails, isAllowedEmail } from '@/lib/server/auth';
import { serverError } from '@/lib/server/routeErrors';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { userFromRequest } from '@/lib/server/firebaseToken';
import { missingGmailSetup } from '@/lib/server/gmailSetup';
import { readConnection } from '@/lib/server/gmailSync';
import type { GmailStatusResponse } from '@/lib/gmailClient';

/** Connection status for the Sync Center card. Never returns the refresh token. */
export async function GET(request: Request) {
  await connection(); // per-request only: never prerender this route
  try {
    return await handle(request);
  } catch (err) {
    return serverError(err, 'Could not read the Gmail connection');
  }
}

async function handle(request: Request): Promise<Response> {
  const user = await userFromRequest(request);
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });

  const allowed = allowedEmails().length > 0 && isAllowedEmail(user.email);
  const missing = missingGmailSetup();
  const base: GmailStatusResponse = { configured: missing.length === 0, allowed, connected: false };
  // Only allowed users learn which variables are missing.
  if (!allowed) return Response.json(base);
  if (missing.length) return Response.json({ ...base, missing });

  const conn = await readConnection(getAdminDb()!, user.uid);
  if (!conn) return Response.json(base);
  return Response.json({
    ...base,
    connected: true,
    email: conn.connectedEmail,
    connectedAt: conn.connectedAt,
    lastSyncedAt: conn.lastSyncedAt ?? null,
    lastResult: conn.lastResult ?? null,
    lastError: conn.lastError ?? null,
    needsReconnect: Boolean(conn.needsReconnect),
  } satisfies GmailStatusResponse);
}
