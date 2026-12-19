import { requireGmailUser } from '@/lib/server/auth';
import { serverError } from '@/lib/server/routeErrors';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { gmailAuthUrl } from '@/lib/server/gmail';
import { missingGmailSetup, notConfiguredResponse } from '@/lib/server/gmailSetup';
import { paths } from '@/lib/server/gmailSync';

const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * Starts the Gmail connection. A browser redirect cannot carry the Firebase ID token header, so
 * the page POSTs here with the token and then navigates to the returned Google consent URL.
 * The OAuth state is "{uid}.{nonce}"; the nonce is stored server-side and checked in the callback.
 */
export async function POST(request: Request) {
  try {
    return await handle(request);
  } catch (err) {
    return serverError(err, 'Could not start the Gmail connection');
  }
}

async function handle(request: Request): Promise<Response> {
  const missing = missingGmailSetup();
  if (missing.length) return notConfiguredResponse(missing);
  const auth = await requireGmailUser(request);
  if (!auth.ok) return auth.response;

  const db = getAdminDb()!;
  const nonce = crypto.randomUUID();
  await db.doc(paths.oauthState(auth.user.uid)).set({ nonce, expiresAt: Date.now() + STATE_TTL_MS });
  return Response.json({ url: gmailAuthUrl(`${auth.user.uid}.${nonce}`, auth.user.email) });
}
