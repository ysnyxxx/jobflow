import { EMAIL_EVENTS, isEmailEvent, type EmailInput, type ParsedEmail } from '@/types/job';
import { JOB_PLATFORMS, normalizeJobFields } from '@/lib/jobFields';

/*
 * Gemini email parser using the REST API with a JSON response schema.
 * https://ai.google.dev/gemini-api/docs/structured-output
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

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
    'Interview = invitation to schedule or attend a live interview; Offer = job offer; On Hold = process paused.',
    'Rejected = the email communicates a negative decision about THIS candidate or application, e.g. "we have decided not to move forward with your application",',
    '"you were not selected", "we are unable to offer you the position", "we regret to inform you that your application was unsuccessful".',
    'Applied = the email confirms an application was submitted or received. Classify it as Applied even when it also contains a generic',
    'response-volume disclaimer such as "unfortunately, we may not be able to reply to every applicant", "due to the high volume of applications",',
    '"only shortlisted / qualified candidates will be notified" or "if you do not hear from us within 2 weeks". Words like "unfortunately" or',
    '"unsuccessful" inside such a disclaimer are NOT a rejection. When in doubt between Applied and Rejected, choose Rejected only if the',
    'email clearly states a decision has been made about this application.',
    'Use null for event when the email is job related but signals none of these. Marketing, newsletters and job alerts are not job related.',
    'Never invent a company, role or ID that is not in the email.',
    `company is the hiring employer. Never use a job board, ATS or sender platform as company (${JOB_PLATFORMS.join(', ')}), nor a no-reply sender name such as "Jobstreet Applications".`,
    'When the sender is such a platform, find the employer in the subject or body, e.g. "submitted to <Company>", "sent to <Company>", "<Role> at <Company>",',
    '"<Company> has received your application". If the employer is not named anywhere, use null for company.',
    'role is only the job title, e.g. "Junior Software Developer": never include sentence fragments such as "was", "was successfully submitted", "has been",',
    'or prefixes such as "Application for", "the position of", "[286264]". Never put company and role in one field:',
    '"Boostorder/Software Engineer - .NET" means company "Boostorder" and role "Software Engineer - .NET".',
    'LinkedIn confirmations (from jobs-noreply@linkedin.com, "Your application was sent to <Company>"): the job title is the line directly under that',
    'header and the next line is "<Company> · <Location>"; ignore lines such as "View job", "Manage applications" and "Applied on <date>".',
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
    // Same clean-up as the rule parser: no job boards as company, no sentence fragments in role.
    ...normalizeJobFields({ company: cleanString(r.company, 120), role: cleanString(r.role, 160) }),
    reqId: cleanString(r.reqId, 60),
    event: isEmailEvent(r.event) ? r.event : null,
    actionRequired: cleanString(r.actionRequired, 200),
    actionDeadline: deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline) ? deadline : null,
    summary: cleanString(r.summary, 200) ?? 'Job-related update',
  };
}

export class GeminiError extends Error {
  constructor(
    message: string,
    /** HTTP status from the Gemini API, when there was a response. */
    readonly status?: number,
    /** How long Google asks us to wait before retrying (RetryInfo), in ms. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'GeminiError';
  }

  /** A rate limit, overload or timeout: retrying later can succeed. */
  get transient(): boolean {
    return this.status === 429 || this.status === 500 || this.status === 503 || this.status === 504;
  }
}

/** "40s" / "1.5s" from Google's RetryInfo, in ms. */
function retryDelayMs(body: string): number | undefined {
  try {
    const details = (JSON.parse(body) as { error?: { details?: { '@type'?: string; retryDelay?: string }[] } }).error?.details ?? [];
    const delay = details.find((d) => d['@type']?.includes('RetryInfo'))?.retryDelay;
    const seconds = delay ? parseFloat(delay) : NaN;
    return Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : undefined;
  } catch {
    return undefined;
  }
}

export async function parseEmailWithGemini(email: EmailInput, now: Date = new Date()): Promise<ParsedEmail> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new GeminiError('GEMINI_API_KEY is not set');

  const text = `From: ${email.from.slice(0, MAX.from)}\nSubject: ${email.subject.slice(0, MAX.subject)}\n\n${email.body.slice(0, MAX.body)}`;
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions(now.toISOString().slice(0, 10)) }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    // Timeout or network failure: worth retrying later.
    throw new GeminiError(`Gemini request failed: ${err instanceof Error ? err.message : String(err)}`, 504);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new GeminiError(`Gemini API ${res.status}: ${detail.slice(0, 200)}`, res.status, retryDelayMs(detail));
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
