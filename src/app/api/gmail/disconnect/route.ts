import { requireGmailUser } from '@/lib/server/auth';
import { serverError } from '@/lib/server/routeErrors';
import { calendarPath, readCalendarConnection } from '@/lib/server/calendar';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { revokeRefreshToken } from '@/lib/server/gmail';
import { missingGmailSetup, notConfiguredResponse } from '@/lib/server/gmailSetup';
import { paths, readConnection } from '@/lib/server/gmailSync';

/** Revokes the Gmail grant at Google and deletes the stored token. Processed-email ids are kept. */
export async function POST(request: Request) {
  try {
    return await handle(request);
  } catch (err) {
    return serverError(err, 'Could not disconnect Gmail');
  }
}

async function handle(request: Request): Promise<Response> {
  const missing = missingGmailSetup();
  if (missing.length) return notConfiguredResponse(missing);
  const auth = await requireGmailUser(request);
  if (!auth.ok) return auth.response;

  const db = getAdminDb()!;
  const conn = await readConnection(db, auth.user.uid);
  const calendar = await readCalendarConnection(db, auth.user.uid);
  if (conn) await revokeRefreshToken(conn.refreshToken);
  const batch = db.batch();
  // Google revokes the whole account's access to JobFlow, so a Calendar token of that account no longer works.
  if (conn && calendar?.connectedEmail.toLowerCase() === conn.connectedEmail.toLowerCase()) batch.delete(db.doc(calendarPath(auth.user.uid)));
  batch.delete(db.doc(paths.gmail(auth.user.uid)));
  batch.delete(db.collection(paths.connections).doc(auth.user.uid));
  await batch.commit();
  return Response.json({ ok: true });
}
