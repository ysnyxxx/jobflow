import { userFromRequest, type VerifiedUser } from './firebaseToken';

/** Accounts allowed to use Gemini and Gmail sync (GEMINI_ALLOWED_EMAILS, comma-separated). */
export function allowedEmails(): string[] {
  return (process.env.GEMINI_ALLOWED_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowedEmail(email: string | null | undefined): boolean {
  return Boolean(email && allowedEmails().includes(email.toLowerCase()));
}

export type AuthResult = { ok: true; user: VerifiedUser } | { ok: false; response: Response };

/**
 * Gmail features need a verified Firebase user on the allowlist. Unlike Gemini parsing, an empty
 * allowlist does not mean "anyone": reading someone's inbox must be opted into explicitly.
 */
export async function requireGmailUser(request: Request, feature = 'Gmail sync'): Promise<AuthResult> {
  const user = await userFromRequest(request);
  if (!user) return { ok: false, response: Response.json({ error: 'Sign in first.' }, { status: 401 }) };
  if (!allowedEmails().length) {
    return { ok: false, response: Response.json({ error: `${feature} is disabled: set GEMINI_ALLOWED_EMAILS on the server.` }, { status: 403 }) };
  }
  if (!isAllowedEmail(user.email)) {
    return { ok: false, response: Response.json({ error: `This account is not allowed to use ${feature}.` }, { status: 403 }) };
  }
  return { ok: true, user };
}
