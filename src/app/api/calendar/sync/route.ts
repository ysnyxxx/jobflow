import { requireGmailUser } from '@/lib/server/auth';
import { syncInterview } from '@/lib/server/calendar';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { missingGmailSetup, notConfiguredResponse } from '@/lib/server/gmailSetup';
import { serverError } from '@/lib/server/routeErrors';

export const maxDuration = 60;

/**
 * Adds, updates or removes one job's interview in Google Calendar. Called only by a click: the
 * daily sync never writes to the calendar. Body: { jobId, action: "save" | "remove" }.
 */
export async function POST(request: Request) {
  try {
    const missing = missingGmailSetup();
    if (missing.length) return notConfiguredResponse(missing);
    const auth = await requireGmailUser(request, 'Calendar sync');
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => null)) as { jobId?: unknown; action?: unknown } | null;
    const jobId = body?.jobId;
    const action = body?.action ?? 'save';
    if (typeof jobId !== 'string' || !/^[\w-]{1,200}$/.test(jobId) || (action !== 'save' && action !== 'remove')) {
      return Response.json({ ok: false, code: 'failed', error: 'Invalid request.' }, { status: 400 });
    }
    const result = await syncInterview(getAdminDb()!, auth.user.uid, jobId, action);
    return Response.json(result, { status: result.ok ? 200 : result.code === 'failed' || result.code === 'api_disabled' ? 502 : 409 });
  } catch (err) {
    return serverError(err, 'Could not update Google Calendar');
  }
}
