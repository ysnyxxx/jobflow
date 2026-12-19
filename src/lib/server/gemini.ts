import { EMAIL_EVENTS, isEmailEvent, type EmailInput, type ParsedEmail } from '@/types/job';

/*
 * Gemini email parser using the REST API with a JSON response schema.
 * https://ai.google.dev/gemini-api/docs/structured-output
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

const nullableString = (description: string) => ({ type: 'STRING', nullable: true, description });

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    isJobRelated: { type: 'BOOLEAN', description: 'True only if the email is about a job application the recipient made.' },
    company: nullableString('Hiring company name, without words like Recruiting or Careers.'),
    role: nullableString('Job title exactly as written in the email.'),
    reqId: nullableString('Requisition / job / reference ID if present.'),
    event: { type: 'STRING', nullable: true, enum: [...EMAIL_EVENTS], description: 'The application stage this email signals.' },
    actionRequired: nullableString('What the candidate must do next, as a short imperative sentence. Null if nothing.'),
    actionDeadline: nullableString('Deadline for the action as YYYY-MM-DD. Null if none.'),
    summary: { type: 'STRING', description: 'One short sentence describing what happened, e.g. "Received online assessment invite".' },
  },
  required: ['isJobRelated', 'company', 'role', 'reqId', 'event', 'actionRequired', 'actionDeadline', 'summary'],
  propertyOrdering: ['isJobRelated', 'company', 'role', 'reqId', 'event', 'actionRequired', 'actionDeadline', 'summary'],
};

function instructions(today: string): string {
  return [
    'You extract job application status updates from emails for a personal job tracker.',
    `Today is ${today}. Resolve relative dates ("by Friday", "within 5 days") against today.`,
    'Event meanings: Applied = application received/confirmed; Assessment = online test, coding challenge, take-home, HireVue or on-demand video interview;',
    'Interview = invitation to schedule or attend a live interview; Offer = job offer; Rejected = not moving forward; On Hold = process paused.',
    'Use null for event when the email is job related but signals none of these. Marketing, newsletters and job alerts are not job related.',
    'Never invent a company, role or ID that is not in the email.',
  ].join(' ');
}

const MAX = { subject: 500, from: 300, body: 12_000 };

function cleanString(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}

/** Validates Gemini's JSON so a malformed answer can never reach the tracker. */
export function sanitizeParsed(raw: unknown): ParsedEmail {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const deadline = cleanString(r.actionDeadline, 10);
  return {
    isJobRelated: r.isJobRelated === true,
    company: cleanString(r.company, 120),
    role: cleanString(r.role, 160),
    reqId: cleanString(r.reqId, 60),
    event: isEmailEvent(r.event) ? r.event : null,
    actionRequired: cleanString(r.actionRequired, 200),
    actionDeadline: deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline) ? deadline : null,
    summary: cleanString(r.summary, 200) ?? 'Job-related update',
  };
}

export class GeminiError extends Error {}

export async function parseEmailWithGemini(email: EmailInput, now: Date = new Date()): Promise<ParsedEmail> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new GeminiError('GEMINI_API_KEY is not set');

  const text = `From: ${email.from.slice(0, MAX.from)}\nSubject: ${email.subject.slice(0, MAX.subject)}\n\n${email.body.slice(0, MAX.body)}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions(now.toISOString().slice(0, 10)) }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new GeminiError(`Gemini API ${res.status}: ${detail.slice(0, 200)}`);
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const out = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  if (!out) throw new GeminiError('Gemini returned no content');
  try {
    return sanitizeParsed(JSON.parse(out));
  } catch {
    throw new GeminiError('Gemini returned invalid JSON');
  }
}
