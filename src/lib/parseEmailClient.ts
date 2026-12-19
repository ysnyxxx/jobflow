import type { EmailInput, ParsedEmail, ParserKind } from '@/types/job';
import { parseEmailWithRules } from './emailParser';

export interface ParseEmailResponse {
  result: ParsedEmail;
  parser: ParserKind;
  /** Why Gemini was not used, when it was expected. */
  notice?: string;
}

export interface ParserStatusResponse {
  geminiConfigured: boolean;
  model: string;
}

/**
 * Parses an email through /api/parse-email. A signed-in user's ID token lets the server use
 * Gemini. If the request fails (offline, server error) the rule-based parser runs in the browser.
 */
export async function parseEmail(email: EmailInput, idToken: string | null): Promise<ParseEmailResponse> {
  try {
    const res = await fetch('/api/parse-email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(idToken ? { authorization: `Bearer ${idToken}` } : {}) },
      body: JSON.stringify(email),
    });
    if (!res.ok) throw new Error(`parse-email ${res.status}`);
    return (await res.json()) as ParseEmailResponse;
  } catch (err) {
    console.warn('Server parser unavailable, parsing in the browser:', err);
    return { result: parseEmailWithRules(email), parser: 'rules', notice: 'The server parser was unreachable, so the email was parsed in your browser.' };
  }
}

export async function fetchParserStatus(): Promise<ParserStatusResponse | null> {
  try {
    const res = await fetch('/api/parse-email', { cache: 'no-store' });
    return res.ok ? ((await res.json()) as ParserStatusResponse) : null;
  } catch {
    return null;
  }
}
