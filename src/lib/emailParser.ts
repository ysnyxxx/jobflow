import type { EmailEvent, EmailInput, ParsedEmail } from '@/types/job';

/*
 * Deterministic, rule-based email parser. It is the fallback when Gemini is not configured
 * (demo mode, E2E tests, signed-out visitors) and runs in both the browser and the server.
 */

const DAY = 24 * 60 * 60 * 1000;

/** Checked in order: the first rule that matches wins, so stronger signals come first. */
const EVENT_RULES: { event: EmailEvent; patterns: RegExp[] }[] = [
  {
    event: 'Rejected',
    patterns: [
      /\bunfortunately\b/i,
      /\bregret to inform\b/i,
      /\b(?:not|won't|will not) (?:be )?(?:moving|proceeding|progressing) (?:forward|further|ahead)?/i,
      /\bdecided (?:not )?to (?:move|proceed|pursue) (?:forward )?with other candidates\b/i,
      /\bother candidates\b/i,
      /\bunsuccessful\b/i,
      /\bposition has been filled\b/i,
    ],
  },
  {
    event: 'Offer',
    patterns: [
      /\boffer letter\b/i,
      /\b(?:pleased|delighted|happy|excited) to (?:extend|offer|make)\b/i,
      /\bextend (?:you )?an offer\b/i,
      /\bjob offer\b/i,
      /\boffer of employment\b/i,
    ],
  },
  {
    event: 'Assessment',
    patterns: [
      /\bassessment\b/i,
      /\bcoding (?:test|challenge|exercise)\b/i,
      /\bhackerrank\b/i,
      /\bcodility\b/i,
      /\bcodesignal\b/i,
      /\bhirevue\b/i,
      /\bonline test\b/i,
      /\btechnical test\b/i,
      /\btake[- ]home\b/i,
      /\bodvi\b/i,
      /\bon[- ]demand video interview\b/i,
    ],
  },
  {
    event: 'Interview',
    patterns: [/\binterview\b/i, /\bschedule a (?:call|chat|meeting)\b/i, /\bavailability for a\b/i, /\bmeet (?:with )?the team\b/i, /\bphone screen\b/i],
  },
  {
    event: 'On Hold',
    patterns: [/\bon hold\b/i, /\bhiring freeze\b/i, /\bpaused (?:the|this|our) (?:hiring|recruitment|role|position)\b/i],
  },
  {
    event: 'Applied',
    patterns: [
      /\bapplication (?:has been )?(?:received|submitted)\b/i,
      /\bthank you for (?:your )?appl(?:ying|ication)\b/i,
      /\bwe(?:'ve| have) received your application\b/i,
      /\bthanks for applying\b/i,
    ],
  },
];

const JOB_HINTS = /\b(?:application|applied|position|role|recruit(?:er|ing|ment)|candidate|hiring|talent acquisition|job)\b/i;

const SUMMARIES: Record<EmailEvent, string> = {
  Applied: 'Application received',
  Assessment: 'Received online assessment invite',
  Interview: 'Invited to interview',
  Offer: 'Received a job offer',
  'On Hold': 'Application put on hold',
  Rejected: 'Application was not successful',
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toIsoDate(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

/** Without a year, pick the next occurrence on or after today. */
function withYear(month: number, day: number, year: number | undefined, now: Date): string | null {
  if (year) return toIsoDate(year, month, day);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let y = now.getUTCFullYear();
  if (Date.UTC(y, month, day) < today) y += 1;
  return toIsoDate(y, month, day);
}

/** Finds the first deadline-like date in the text. Exported for tests. */
export function findDeadline(text: string, now: Date = new Date()): string | null {
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return toIsoDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  // "December 25, 2026" / "Dec 25"
  const mdy = text.match(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, 'i'));
  if (mdy) return withYear(MONTHS.indexOf(mdy[1].slice(0, 3).toLowerCase()), Number(mdy[2]), mdy[3] ? Number(mdy[3]) : undefined, now);

  // "25 December 2026" / "25th Dec"
  const dmy = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\.?(?:,?\\s+(20\\d{2}))?\\b`, 'i'));
  if (dmy) return withYear(MONTHS.indexOf(dmy[2].slice(0, 3).toLowerCase()), Number(dmy[1]), dmy[3] ? Number(dmy[3]) : undefined, now);

  // "within 5 days" / "in the next 3 days"
  const within = text.match(/\b(?:within|in the next|in)\s+(\d{1,2})\s+(?:calendar |business )?days?\b/i);
  if (within) {
    const d = new Date(now.getTime() + Number(within[1]) * DAY);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  return null;
}

const SENDER_NOISE = /\b(?:recruiting|recruitment|careers?|talent(?: acquisition)?|hiring(?: team)?|hr|human resources|jobs|team|no-?reply|notifications?|via \w+)\b/gi;

/** "Nimbus Labs Recruiting <careers@nimbuslabs.com>" → "Nimbus Labs". */
function companyFromSender(from: string): string | null {
  const name = from.replace(/<[^>]*>/g, '').replace(/["']/g, '').trim();
  if (name && !name.includes('@')) {
    const cleaned = name.replace(SENDER_NOISE, '').replace(/\s{2,}/g, ' ').replace(/^[\s,|-]+|[\s,|-]+$/g, '');
    if (cleaned.length >= 2) return cleaned;
  }
  const domain = from.match(/@([a-z0-9-]+)\./i)?.[1];
  if (domain && !/^(gmail|outlook|hotmail|yahoo|workday|myworkday|greenhouse|lever|smartrecruiters|icims|successfactors)$/i.test(domain)) {
    return domain.charAt(0).toUpperCase() + domain.slice(1);
  }
  return null;
}

function companyFromText(text: string): string | null {
  const m = text.match(/\b(?:at|with|from|join)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})/);
  if (!m) return null;
  const name = m[1].replace(/[.,]+$/, '').trim();
  return /^(?:The|We|Our|You|Your|This|Please)$/.test(name) ? null : name;
}

function clean(value: string | undefined): string | null {
  const v = value?.replace(/\s+/g, ' ').replace(/^[\s"'“”-]+|[\s"'“”.,-]+$/g, '').trim();
  return v && v.length >= 2 && v.length <= 80 ? v : null;
}

function findRole(subject: string, body: string): string | null {
  const text = `${subject}\n${body}`;
  const patterns = [
    /\bfor (?:the |our )?(?:position of |role of )?([A-Z][^\n.,;:()]{2,80}?)\s+(?:position|role|opening|vacancy)\b/,
    /\b(?:position|role)(?: of)?:\s*([^\n.;]{2,80})/i,
    /\bapplication for (?:the )?([A-Z][^\n.,;:()]{2,80}?)(?:\s+(?:position|role)|\s+at\b|\s*[-–—|(]|$)/m,
    /\b(?:position|role) of ([A-Z][^\n.,;:()]{2,80}?)(?:\s+at\b|[.,\n])/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    const role = clean(m?.[1]);
    if (role) return role;
  }
  return null;
}

function findReqId(text: string): string | null {
  const m = text.match(/\b(?:req(?:uisition)?\.?\s*(?:id|#|no\.?|number)?|job\s*(?:id|#|no\.?)|ref(?:erence)?\s*(?:id|#|no\.?|number)?)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,})/i);
  return m ? m[1].toUpperCase() : null;
}

function formatDeadline(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function actionFor(event: EmailEvent | null, deadline: string | null): string | null {
  const by = deadline ? ` by ${formatDeadline(deadline)}` : '';
  switch (event) {
    case 'Assessment':
      return `Complete the assessment${by}`;
    case 'Interview':
      return deadline ? `Confirm interview availability${by}` : 'Reply with your interview availability';
    case 'Offer':
      return `Review and respond to the offer${by}`;
    default:
      return null;
  }
}

export function parseEmailWithRules(email: EmailInput, now: Date = new Date()): ParsedEmail {
  const subject = email.subject ?? '';
  const body = email.body ?? '';
  const from = email.from ?? '';
  const text = `${subject}\n${body}`;

  const event = EVENT_RULES.find((r) => r.patterns.some((p) => p.test(text)))?.event ?? null;
  const isJobRelated = event !== null || JOB_HINTS.test(text);
  if (!isJobRelated) {
    return { isJobRelated: false, company: null, role: null, reqId: null, event: null, actionRequired: null, actionDeadline: null, summary: 'Not a job application email.' };
  }

  // Deadlines only matter when the email asks for something.
  const deadline = event === 'Assessment' || event === 'Interview' || event === 'Offer' ? findDeadline(body || subject, now) : null;
  return {
    isJobRelated: true,
    company: companyFromSender(from) ?? companyFromText(text),
    role: findRole(subject, body),
    reqId: findReqId(text),
    event,
    actionRequired: actionFor(event, deadline),
    actionDeadline: deadline,
    summary: event ? SUMMARIES[event] : 'Job-related update',
  };
}
