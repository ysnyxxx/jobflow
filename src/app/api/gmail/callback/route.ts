import { connection } from 'next/server';
import { isAllowedEmail } from '@/lib/server/auth';
import { getAdminDb } from '@/lib/server/firebaseAdmin';
import { exchangeCode, revokeRefreshToken } from '@/lib/server/gmail';
import { missingGmailSetup } from '@/lib/server/gmailSetup';
import { paths } from '@/lib/server/gmailSync';

/** Google redirects here after consent. Every outcome returns to /sync?gmail=<result>. */
export async function GET(request: Request) {
  await connection(); // per-request only: never prerender this route
  const url = new URL(request.url);
  const back = (result: string) => Response.redirect(new URL(`/sync?gmail=${result}`, url.origin), 303);

  if (missingGmailSetup().length) return back('not_configured');
  if (url.searchParams.get('error')) return back('denied');

  const code = url.searchParams.get('code');
  const [uid, nonce] = (url.searchParams.get('state') ?? '').split('.');
  if (!code || !uid || !nonce) return back('invalid');

  // The state must match the one issued to this user in the last 10 minutes, and works once.
  const db = getAdminDb()!;
  const stateRef = db.doc(paths.oauthState(uid));
  let state: FirebaseFirestore.DocumentData | undefined;
  try {
    state = (await stateRef.get()).data();
    await stateRef.delete();
  } catch (err) {
    console.error('Gmail callback could not read Firestore (check the service account permissions):', err);
    return back('server_error');
  }
  if (!state || state.nonce !== nonce || typeof state.expiresAt !== 'number' || state.expiresAt < Date.now()) return back('expired');

  let tokens: { refreshToken: string; email: string };
  try {
    tokens = await exchangeCode(code);
  } catch (err) {
    console.error('Gmail token exchange failed:', err);
    return back('failed');
  }
  if (!isAllowedEmail(tokens.email)) {
    await revokeRefreshToken(tokens.refreshToken);
    return back('not_allowed');
  }

  const now = new Date().toISOString();
  try {
    const batch = db.batch();
  batch.set(db.doc(paths.gmail(uid)), {
    refreshToken: tokens.refreshToken,
    connectedEmail: tokens.email,
    connectedAt: now,
    lastError: null,
    needsReconnect: false,
  });
    batch.set(db.collection(paths.connections).doc(uid), { uid, connectedAt: now });
    await batch.commit();
  } catch (err) {
    console.error('Gmail callback could not save the connection:', err);
    await revokeRefreshToken(tokens.refreshToken);
    return back('server_error');
  }
  return back('connected');
}
