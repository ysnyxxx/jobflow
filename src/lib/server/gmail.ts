import type { EmailInput } from '@/types/job';

/*
 * Phase 2 scaffold: read recent job emails from Gmail with the gmail.readonly scope.
 * Uses the REST API directly so no extra SDK is needed. Untested against a live account.
 * https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages
 */

export const GMAIL_ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN'] as const;

/** Narrow the inbox to likely recruiting emails from the last day. */
export const DEFAULT_GMAIL_QUERY =
  'newer_than:1d -category:promotions (application OR applying OR interview OR assessment OR offer OR unfortunately OR "next steps" OR hackerrank OR codility)';

export function missingGmailEnv(): string[] {
  return GMAIL_ENV.filter((k) => !process.env[k]?.trim());
}

/** Exchanges the long-lived refresh token for a short-lived access token. */
export async function getGmailAccessToken(): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) throw new Error(`Google token refresh failed: ${res.status}`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('Google token refresh returned no access token');
  return data.access_token;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

interface GmailMessage {
  id: string;
  payload?: GmailPart & { headers?: { name: string; value: string }[] };
  snippet?: string;
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

/** Prefers text/plain; falls back to text/html with tags stripped. */
function extractBody(part: GmailPart | undefined): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) return decodeBase64Url(part.body.data);
  for (const p of part.parts ?? []) {
    const text = extractBody(p);
    if (text) return text;
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return decodeBase64Url(part.body.data).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

export interface GmailEmail extends EmailInput {
  id: string;
}

export async function fetchRecentJobEmails(accessToken: string, query = DEFAULT_GMAIL_QUERY, max = 25): Promise<GmailEmail[]> {
  const auth = { authorization: `Bearer ${accessToken}` };
  const list = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${new URLSearchParams({ q: query, maxResults: String(max) })}`, {
    headers: auth,
  });
  if (!list.ok) throw new Error(`Gmail list failed: ${list.status}`);
  const { messages = [] } = (await list.json()) as { messages?: { id: string }[] };

  const emails: GmailEmail[] = [];
  for (const { id } of messages) {
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, { headers: auth });
    if (!res.ok) continue;
    const msg = (await res.json()) as GmailMessage;
    const header = (name: string) => msg.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
    emails.push({
      // Gmail ids are stable, so re-running the sync never applies the same email twice.
      id: `gmail-${msg.id}`,
      from: header('from'),
      subject: header('subject'),
      body: extractBody(msg.payload) || msg.snippet || '',
    });
  }
  return emails;
}
