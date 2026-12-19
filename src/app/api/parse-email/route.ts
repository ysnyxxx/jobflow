import { connection } from 'next/server';
import { parseEmailWithRules } from '@/lib/emailParser';
import { userFromRequest } from '@/lib/server/firebaseToken';
import { geminiModel, isGeminiConfigured, parseEmailWithGemini } from '@/lib/server/gemini';
import type { ParseEmailResponse, ParserStatusResponse } from '@/lib/parseEmailClient';
import type { EmailInput } from '@/types/job';

const LIMITS = { subject: 500, from: 300, body: 20_000 };

/** Which parser the server can offer. The browser uses it for the mode badge. */
export async function GET() {
  await connection(); // read env per request, not at build time
  return Response.json({ geminiConfigured: isGeminiConfigured(), model: geminiModel() } satisfies ParserStatusResponse);
}

/** Emails allowed to use Gemini. Empty means any signed-in user. */
function allowedEmails(): string[] {
  return (process.env.GEMINI_ALLOWED_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: 'Body must be JSON: { subject, from, body }' }, { status: 400 });
  }
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const email: EmailInput = {
    subject: typeof r.subject === 'string' ? r.subject.slice(0, LIMITS.subject) : '',
    from: typeof r.from === 'string' ? r.from.slice(0, LIMITS.from) : '',
    body: typeof r.body === 'string' ? r.body.slice(0, LIMITS.body) : '',
  };
  if (!email.subject.trim() && !email.body.trim()) {
    return Response.json({ error: 'Add a subject or body to parse.' }, { status: 400 });
  }

  const rules = (notice?: string) => Response.json({ result: parseEmailWithRules(email), parser: 'rules', notice } satisfies ParseEmailResponse);

  // Gemini costs quota, so only verified, allowed users get it. Everyone else gets the rule-based parser.
  if (!isGeminiConfigured()) return rules();
  const user = await userFromRequest(request);
  if (!user) return rules();
  const allow = allowedEmails();
  if (allow.length && !(user.email && allow.includes(user.email.toLowerCase()))) {
    return rules('Gemini is limited to allowed accounts, so the rule-based parser was used.');
  }

  try {
    const result = await parseEmailWithGemini(email);
    return Response.json({ result, parser: 'gemini' } satisfies ParseEmailResponse);
  } catch (err) {
    console.error('Gemini parse failed, using rules:', err);
    return rules('Gemini was unavailable, so the rule-based parser was used.');
  }
}
