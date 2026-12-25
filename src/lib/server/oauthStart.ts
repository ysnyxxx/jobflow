import { requireGmailUser } from './auth';
import { calendarAuthUrl } from './calendar';
import { getAdminDb } from './firebaseAdmin';
import { gmailAuthUrl } from './gmail';
import { missingGmailSetup, notConfiguredResponse } from './gmailSetup';
import { paths, readConnection } from './gmailSync';

export type OAuthKind = 'gmail' | 'calendar';

const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * Starts a Google connection. A browser redirect cannot carry the Firebase ID token header, so
 * the page POSTs here with the token and then navigates to the returned Google consent URL.
 * The OAuth state is "{uid}.{nonce}.{kind}"; nonce and kind are stored and checked in the callback,
 * which Gmail and Calendar share so only one redirect URI has to be registered.
 */
export async function startOAuth(request: Request, kind: OAuthKind): Promise<Response> {
  const missing = missingGmailSetup();
  if (missing.length) return notConfiguredResponse(missing);
  const auth = await requireGmailUser(request, kind === 'calendar' ? 'Calendar sync' : 'Gmail sync');
  if (!auth.ok) return auth.response;

  const db = getAdminDb()!;
  const { uid, email } = auth.user;
  const nonce = crypto.randomUUID();
  await db.doc(paths.oauthState(uid)).set({ nonce, kind, expiresAt: Date.now() + STATE_TTL_MS });
  const state = `${uid}.${nonce}.${kind}`;
  if (kind === 'gmail') return Response.json({ url: gmailAuthUrl(state, email) });
  const gmail = await readConnection(db, uid);
  return Response.json({ url: calendarAuthUrl(state, gmail?.connectedEmail ?? email) });
}
