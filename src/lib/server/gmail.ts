import { gmail, type gmail_v1 } from '@googleapis/gmail';
import { OAuth2Client } from 'google-auth-library';

/*
 * Gmail access with the read-only scope: OAuth consent, token exchange and fetching recent
 * recruiting emails. Server-only (Route Handlers and src/lib/server).
 */

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const OAUTH_ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'] as const;

/** Likely recruiting emails from the last 3 days, without promotions or social noise. */
export const GMAIL_QUERY =
  'newer_than:3d -category:promotions -category:social (application OR applying OR interview OR assessment OR "coding test" OR offer OR unfortunately OR recruiter OR careers OR hackerrank OR codility)';
export const MAX_EMAILS_PER_RUN = 20;

export function missingOAuthEnv(): string[] {
  return OAUTH_ENV.filter((k) => !process.env[k]?.trim());
}

export function createOAuthClient(): OAuth2Client {
  return new OAuth2Client({
    clientId: process.env.GOOGLE_CLIENT_ID?.trim(),
    clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim(),
    redirectUri: process.env.GOOGLE_REDIRECT_URI?.trim(),
  });
}

/** Consent URL. offline + consent makes Google return a refresh token every time. */
export function gmailAuthUrl(state: string, loginHint?: string | null): string {
  return createOAuthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [GMAIL_SCOPE],
    include_granted_scopes: false,
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
}

/** The refresh token was revoked or expired: the user has to connect again. */
export class GmailAuthError extends Error {}

function isInvalidGrant(err: unknown): boolean {
  const e = err as { message?: string; response?: { data?: { error?: string } } };
  return e?.response?.data?.error === 'invalid_grant' || /invalid_grant/i.test(e?.message ?? '');
}

function gmailClient(refreshToken: string): gmail_v1.Gmail {
  const auth = createOAuthClient();
  auth.setCredentials({ refresh_token: refreshToken });
  return gmail({ version: 'v1', auth });
}

/** Exchanges the OAuth code and returns the refresh token and the Gmail address it belongs to. */
export async function exchangeCode(code: string): Promise<{ refreshToken: string; email: string }> {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) throw new Error('Google returned no refresh token. Remove JobFlow from your Google account permissions and connect again.');
  const profile = await gmailClient(tokens.refresh_token).users.getProfile({ userId: 'me' });
  const email = profile.data.emailAddress;
  if (!email) throw new Error('Could not read the Gmail address.');
  return { refreshToken: tokens.refresh_token, email };
}

export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  try {
    await createOAuthClient().revokeToken(refreshToken);
  } catch {
    // Already revoked or expired: nothing to undo.
  }
}

// ---------------------------------------------------------------------------
// Reading messages
// ---------------------------------------------------------------------------

export interface GmailEmail {
  messageId: string;
  subject: string;
  from: string;
  body: string;
  receivedAt: string | null;
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findPart(part: gmail_v1.Schema$MessagePart | undefined, mimeType: string): string | null {
  if (!part) return null;
  if (part.mimeType === mimeType && part.body?.data) return decodeBase64Url(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mimeType);
    if (found) return found;
  }
  return null;
}

/** Plain-text body: text/plain when present, otherwise text/html with the markup removed. */
export function extractBody(payload: gmail_v1.Schema$MessagePart | undefined, snippet?: string | null): string {
  const plain = findPart(payload, 'text/plain');
  if (plain?.trim()) return plain.trim();
  const html = findPart(payload, 'text/html');
  if (html) return htmlToText(html);
  return snippet ?? '';
}

export async function fetchRecentJobEmails(refreshToken: string, query = GMAIL_QUERY, max = MAX_EMAILS_PER_RUN): Promise<GmailEmail[]> {
  const api = gmailClient(refreshToken);
  try {
    const list = await api.users.messages.list({ userId: 'me', q: query, maxResults: max });
    const emails: GmailEmail[] = [];
    for (const { id } of list.data.messages ?? []) {
      if (!id) continue;
      const { data } = await api.users.messages.get({ userId: 'me', id, format: 'full' });
      const header = (name: string) => data.payload?.headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? '';
      emails.push({
        messageId: id,
        subject: header('subject'),
        from: header('from'),
        body: extractBody(data.payload ?? undefined, data.snippet),
        receivedAt: data.internalDate ? new Date(Number(data.internalDate)).toISOString() : null,
      });
    }
    return emails;
  } catch (err) {
    if (isInvalidGrant(err)) throw new GmailAuthError('Gmail access expired or was revoked. Connect Gmail again.');
    throw err;
  }
}
