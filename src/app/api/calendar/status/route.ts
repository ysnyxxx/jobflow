import { connection } from 'next/server';
import type { CalendarStatusResponse } from '@/lib/calendarClient';
import { allowedEmails, isAllowedEmail } from '@/lib/server/auth';
import { readCalendarConnection } from '@/lib/server/calendar';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { userFromRequest } from '@/lib/server/firebaseToken';
import { missingGmailSetup } from '@/lib/server/gmailSetup';
import { serverError } from '@/lib/server/routeErrors';

/** Whether interviews can be written to Google Calendar. Never returns the refresh token. */
export async function GET(request: Request) {
  await connection(); // per-request only: never prerender this route
  try {
    const user = await userFromRequest(request);
    if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
    const available = allowedEmails().length > 0 && isAllowedEmail(user.email) && !missingGmailSetup().length;
    const conn = available ? await readCalendarConnection(getAdminDb()!, user.uid) : null;
    return Response.json({
      available,
      connected: Boolean(conn && !conn.needsReconnect),
      needsReconnect: Boolean(conn?.needsReconnect),
      email: conn?.connectedEmail ?? null,
    } satisfies CalendarStatusResponse);
  } catch (err) {
    return serverError(err, 'Could not read the Calendar connection');
  }
}
