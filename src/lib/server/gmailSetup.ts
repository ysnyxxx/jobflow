import { missingAdminEnv } from './firebaseAdmin';
import { missingOAuthEnv } from './gmail';

/** Every server variable Gmail sync needs that is not set. */
export function missingGmailSetup(): string[] {
  return [...missingOAuthEnv(), ...missingAdminEnv()];
}

export function notConfiguredResponse(missing: string[]): Response {
  return Response.json(
    { ok: false, configured: false, error: 'Gmail sync is not configured on this server.', missing },
    { status: 503 },
  );
}
