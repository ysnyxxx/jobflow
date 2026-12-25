import { extractCandidateLinks } from '@/lib/emailLinks';
import type { CandidateLink } from '@/types/job';
import { gmail, type gmail_v1 } from '@googleapis/gmail';
import { cleanEmailText, htmlToText } from '@/lib/emailText';
import { OAuth2Client } from 'google-auth-library';

/*
 * Gmail access with the read-only scope: OAuth consent, token exchange and fetching recent
 * recruiting emails. Server-only (Route Handlers and src/lib/server).
 */

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const OAUTH_ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'] as const;

/** Likely recruiting emails from the last `days` days (promotions, social and the user's own mail excluded). */
export function gmailQuery(days = 3): string {
  return `newer_than:${days}d -category:promotions -category:social -from:me (application OR applying OR interview OR assessment OR "coding test" OR offer OR unfortunately OR recruiter OR careers OR hackerrank OR codility)`;
}

export const GMAIL_QUERY = gmailQuery(3);
/** Message ids listed per run. Listing is one cheap call, so handled emails never crowd out unread ones. */
export const MAX_LISTED = 200;
/** Unhandled emails downloaded and parsed per run; the rest are queued. */
export const MAX_EMAILS_PER_RUN = 40;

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

export function isInvalidGrant(err: unknown): boolean {
  const e = err as { message?: string; response?: { data?: { error?: string } } };
  return e?.response?.data?.error === 'invalid_grant' || /invalid_grant/i.test(e?.message ?? '');
}

/** Gmail allows each user a limited number of reads per minute. */
export function isGmailRateLimit(err: unknown): boolean {
  const e = err as { message?: string; response?: { status?: number } };
  return e?.response?.status === 429 || /quota exceeded|rate limit/i.test(e?.message ?? '');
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
  threadId?: string | null;
  links?: CandidateLink[];
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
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
  if (plain?.trim()) return cleanEmailText(plain);
  const html = findPart(payload, 'text/html');
  if (html) return cleanEmailText(htmlToText(html));
  return snippet ?? '';
}

/** Ids of the newest matching messages, newest first. */
export async function listJobEmailIds(refreshToken: string, query = GMAIL_QUERY, max = MAX_LISTED): Promise<string[]> {
  try {
    const list = await gmailClient(refreshToken).users.messages.list({ userId: 'me', q: query, maxResults: max });
    return (list.data.messages ?? []).flatMap((m) => (m.id ? [m.id] : []));
  } catch (err) {
    if (isInvalidGrant(err)) throw new GmailAuthError('Gmail access expired or was revoked. Connect Gmail again.');
    throw err;
  }
}

export interface FetchedEmails {
  emails: GmailEmail[];
  /** Could not be read this time; worth trying again. */
  failed: string[];
  /** No longer in the mailbox. */
  gone: string[];
}

const FETCH_CONCURRENCY = 5;

/** Downloads messages in the given order. One unreadable message does not stop the others. */
export async function fetchEmails(refreshToken: string, ids: string[]): Promise<FetchedEmails> {
  const api = gmailClient(refreshToken);
  const result: FetchedEmails = { emails: [], failed: [], gone: [] };
  const read = async (id: string): Promise<GmailEmail | null> => {
    try {
      const { data } = await api.users.messages.get({ userId: 'me', id, format: 'full' });
      const header = (name: string) => data.payload?.headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? '';
      return {
        messageId: id,
        subject: header('subject'),
        from: header('from'),
        body: extractBody(data.payload ?? undefined, data.snippet),
        threadId: data.threadId ?? null,
        links: extractCandidateLinks(findPart(data.payload ?? undefined, 'text/html'), findPart(data.payload ?? undefined, 'text/plain')),
        receivedAt: data.internalDate ? new Date(Number(data.internalDate)).toISOString() : null,
      };
    } catch (err) {
      if (isInvalidGrant(err)) throw new GmailAuthError('Gmail access expired or was revoked. Connect Gmail again.');
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status !== 404) console.error('Could not read one Gmail message:', err instanceof Error ? err.message : err);
      (status === 404 ? result.gone : result.failed).push(id);
      return null;
    }
  };
  for (let i = 0; i < ids.length; i += FETCH_CONCURRENCY) {
    const batch = await Promise.all(ids.slice(i, i + FETCH_CONCURRENCY).map(read));
    result.emails.push(...batch.filter((e): e is GmailEmail => e !== null));
  }
  return result;
}
