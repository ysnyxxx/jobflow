import { requireGmailUser } from '@/lib/server/auth';
import { calendarPath, readCalendarConnection } from '@/lib/server/calendar';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { revokeRefreshToken } from '@/lib/server/gmail';
import { missingGmailSetup, notConfiguredResponse } from '@/lib/server/gmailSetup';
import { readConnection } from '@/lib/server/gmailSync';
import { serverError } from '@/lib/server/routeErrors';

/**
 * Deletes JobFlow's Calendar token. Events already added stay in the calendar. Google revokes
 * access per app and account, not per token, so revoking here would also cut off Gmail sync:
 * it is done only when Gmail is not connected with the same account.
 */
export async function POST(request: Request) {
  try {
    const missing = missingGmailSetup();
    if (missing.length) return notConfiguredResponse(missing);
    const auth = await requireGmailUser(request, 'Calendar sync');
    if (!auth.ok) return auth.response;
    const db = getAdminDb()!;
    const { uid } = auth.user;
    const [conn, gmail] = await Promise.all([readCalendarConnection(db, uid), readConnection(db, uid)]);
    if (conn && gmail?.connectedEmail.toLowerCase() !== conn.connectedEmail.toLowerCase()) await revokeRefreshToken(conn.refreshToken);
    await db.doc(calendarPath(uid)).delete();
    return Response.json({ ok: true });
  } catch (err) {
    return serverError(err, 'Could not disconnect Google Calendar');
  }
}
