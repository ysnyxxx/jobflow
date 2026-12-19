import { createRemoteJWKSet, jwtVerify } from 'jose';

/*
 * Verifies a Firebase Auth ID token without the Admin SDK: the token is a JWT signed by Google's
 * securetoken service, so checking its signature, issuer and audience is enough.
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */

const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

export interface VerifiedUser {
  uid: string;
  email: string | null;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser | null> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId || !token) return null;
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ['RS256'],
    });
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    return { uid: payload.sub, email: typeof payload.email === 'string' ? payload.email : null };
  } catch {
    return null;
  }
}

/** Reads "Authorization: Bearer <token>" and verifies it. */
export async function userFromRequest(request: Request): Promise<VerifiedUser | null> {
  const header = request.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? verifyFirebaseIdToken(match[1].trim()) : null;
}
