import { buildActionItem } from './emailLinks';
import type { EmailEvent, EmailInput, ParsedEmail } from '@/types/job';
import { cleanEmailText } from './emailText';
import { PLATFORM_DOMAIN, cleanCompany, cleanRole, looksLikeRole, normalizeJobFields } from './jobFields';

/*
 * Deterministic, rule-based email parser. It is the fallback when Gemini is not configured
 * (demo mode, E2E tests, signed-out visitors) and runs in both the browser and the server.
 */

const DAY = 24 * 60 * 60 * 1000;

/** Checked in order: the first rule that matches wins, so stronger signals come first. */
const EVENT_RULES: { event: EmailEvent; patterns: RegExp[] }[] = [
  {
    event: 'Rejected',
    // Runs on text with response-volume disclaimers removed (see stripDisclaimers).
    patterns: [
      /\bunfortunately\b/i,
      /\bregret to inform\b/i,
      /\b(?:have|has) not been (?:selected|successful|shortlisted)\b/i,
      /\bnot (?:been )?selected\b/i,
      /\bunable to offer you\b/i,
      /\bwill not be offering\b/i,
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
      /\bapplication\b[^.\n]{0,80}\b(?:successfully )?(?:submitted|received)\b/i,
      /\bthank you for (?:your )?appl(?:ying|ication)\b/i,
      /\bwe(?:'ve| have) received your application\b/i,
      /\bthanks for applying\b/i,
      /\byour application was sent to\b/i,
      /\byou applied (?:to|for)\b/i,
      /\bapplication (?:was|has been) (?:successfully )?(?:sent|submitted|received|delivered)\b/i,
    ],
  },
];

/**
 * Sentences that look negative but only describe recruiting volume, e.g. "unfortunately, we may not
 * be able to personally answer each one" or "only qualified candidates will be notified". They are
 * common in application confirmations and say nothing about this candidate, so they are removed
 * before event detection.
 */
const DISCLAIMERS: RegExp[] = [
  /\b(?:not|unable to|cannot|can't|won't) (?:be able to )?(?:personally |individually )?(?:reply|respond|answer|get back|contact|acknowledge)\w*(?: to)? (?:each|every|all|individual)/i,
  /\bonly (?:the )?(?:qualified|shortlisted|short-listed|successful|selected|suitable|matching) (?:candidates|applicants|applications|profiles)\b/i,
  /\b(?:due to|because of|given) (?:the )?(?:high|large|overwhelming|significant) (?:volume|number) of (?:applications|applicants|responses|candidates)\b/i,
  /\bif you (?:do not|don't|have not|haven't|did not|didn't) (?:hear|heard|receive)\b/i,
];

export function stripDisclaimers(text: string): string {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => !DISCLAIMERS.some((d) => d.test(sentence)))
    .join('\n');
}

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

const SENDER_NOISE = /\b(?:recruiting|recruitment|careers?|talent(?: acquisition)?|hiring(?: team)?|hr|human resources|jobs|team|no-?reply|notifications?)\b|\bvia\s+[\w.-]+/gi;

/** "Nimbus Labs Recruiting <careers@nimbuslabs.com>" → "Nimbus Labs". Null for job boards and ATS senders. */
function companyFromSender(from: string): string | null {
  const name = from.replace(/<[^>]*>/g, '').replace(/["']/g, '').trim();
  if (name && !name.includes('@')) {
    const cleaned = name.replace(SENDER_NOISE, '').replace(/\s{2,}/g, ' ').replace(/^[\s,|-]+|[\s,|-]+$/g, '');
    if (cleaned.length >= 2) return cleanCompany(cleaned);
  }
  if (PLATFORM_DOMAIN.test(from)) return null;
  const domain = from.match(/@([a-z0-9-]+)\./i)?.[1];
  if (domain && !/^(gmail|outlook|hotmail|yahoo|live|icloud)$/i.test(domain)) {
    return cleanCompany(domain.charAt(0).toUpperCase() + domain.slice(1));
  }
  return null;
}

/** A capitalised name of up to 7 words on one line: "Boostorder", "Konica Minolta Business Solutions (M) Sdn Bhd". */
const NAME = "([A-Z0-9][\\w&'’()-]*(?:\\.[A-Za-z0-9]+)*(?:[ \\t]+(?:[A-Z0-9&(][\\w&'’()-]*(?:\\.[A-Za-z0-9]+)*|of|and|de|du|la|&)){0,6})";

/** Where job boards name the employer, strongest first. */
const COMPANY_IN_TEXT: RegExp[] = [
  new RegExp(`\\b(?:submitted|sent|forwarded|delivered)\\s+to\\s+${NAME}`),
  new RegExp(`\\byour application (?:to|with)\\s+${NAME}`),
  new RegExp(`(?:^|\\n|[.!]\\s)${NAME}\\s+(?:has\\s+)?(?:received|reviewed) your application`),
  new RegExp(`\\b(?:applied|applying) (?:to|for)\\s+[^\\n]+?\\s+at\\s+${NAME}`),
  new RegExp(`\\binterest in (?:joining |working (?:at|with|for) )?${NAME}`),
  new RegExp(`\\b(?:at|with|from|join)\\s+${NAME}`, 'g'),
];

const NOT_A_COMPANY = /^(?:The|We|Our|You|Your|This|That|Please|Thank|Thanks|Hi|Dear|Applied|Application|Regards|Best|Team|Unfortunately|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Jan\w*|Feb\w*|Mar\w*|Apr\w*|May|Jun\w*|Jul\w*|Aug\w*|Sep\w*|Oct\w*|Nov\w*|Dec\w*)\b/;

function companyFromText(text: string): string | null {
  for (const re of COMPANY_IN_TEXT) {
    const matches = re.global ? [...text.matchAll(re)] : [text.match(re)];
    for (const m of matches) {
      const name = m?.[1]?.trim();
      if (!name || NOT_A_COMPANY.test(name) || looksLikeRole(name)) continue;
      const company = cleanCompany(name);
      if (company) return company;
    }
  }
  return null;
}

const LINKEDIN_HEADER = /\byour application was sent to\s+([^\n]+)/i;
const GENERIC_LINE = /^(?:view (?:job|similar jobs?|application)|manage (?:your )?applications?|applied on\b|applied\b|see (?:all|more)|now,? |track your|you applied|your application|your profile|easy apply|top job picks|jobs? you may be interested|linkedin\b|\d+ (?:applicants?|days?|weeks?|hours?))/i;

/**
 * LinkedIn: "Your application was sent to <Company>", then the title on its own line, then
 * "<Company> · <Location>", then "Applied on <date>".
 */
function fromLinkedIn(subject: string, body: string): { company: string | null; role: string | null } | null {
  const header = body.match(LINKEDIN_HEADER) ?? subject.match(LINKEDIN_HEADER);
  if (!header) return null;
  let company = cleanCompany(header[1].replace(/[.!]+\s*$/, ''));
  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const start = lines.findIndex((l) => LINKEDIN_HEADER.test(l));
  let role: string | null = null;
  for (const line of lines.slice(start + 1, start + 8)) {
    const dotted = line.match(/^(.+?)\s+·\s+.+$/); // "<Company> · <Location>"
    if (dotted) {
      company ??= cleanCompany(dotted[1]);
      continue;
    }
    if (GENERIC_LINE.test(line) || (company && line.toLowerCase() === company.toLowerCase())) continue;
    role = cleanRole(line);
    if (role) break;
  }
  // "You applied to <Role> at <Company>" style subjects.
  const applied = subject.match(/\byou applied (?:to|for)\s+(.+?)\s+at\s+(.+)$/i);
  if (applied) {
    role ??= cleanRole(applied[1]);
    company ??= cleanCompany(applied[2]);
  }
  return { company, role };
}

function findRole(subject: string, body: string): string | null {
  const text = `${subject}\n${body}`;
  const patterns = [
    // "Your application for Junior Software Developer was successfully submitted"
    /\b(?:application|applied) (?:for|to) (?:the )?(?:position of |role of )?([A-Z][^\n]{2,100}?)\s+(?:was|has been|is|have been)\s+(?:successfully\s+)?(?:submitted|sent|received|delivered)/,
    /\byou applied (?:for|to) (?:the )?([A-Z][^\n]{2,100}?)\s+(?:at|with)\s+/i,
    /\bfor (?:the |our )?(?:position of |role of )?([A-Z][^\n.,;:]{2,80}?)\s+(?:position|role|opening|vacancy)\b/,
    /\b(?:position|role)(?: of)?:\s*([^\n.;]{2,80})/i,
    /\bapplication for (?:the )?([A-Z][^\n.,;:()]{2,80}?)(?:\s+(?:position|role)|\s+at\b|\s+(?:was|has been|is)\b|\s*[-–—|(]|$)/m,
    /\b(?:position|role) of ([A-Z][^\n.,;:]{2,80}?)(?:\s+at\b|[.,\n]|$)/,
  ];
  for (const re of patterns) {
    const role = cleanRole(text.match(re)?.[1]);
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

/** Company and role: LinkedIn's layout first, then the sender (unless it is a job board), then the text. */
function findJobFields(subject: string, body: string, from: string): { company: string | null; role: string | null } {
  const text = `${subject}\n${body}`;
  const linkedIn = fromLinkedIn(subject, body);
  const company = linkedIn?.company ?? companyFromSender(from) ?? companyFromText(text);
  const role = linkedIn?.role ?? findRole(subject, body);
  return normalizeJobFields({ company, role });
}

export function parseEmailWithRules(email: EmailInput, now: Date = new Date()): ParsedEmail {
  const subject = email.subject ?? '';
  const body = cleanEmailText(email.body ?? '');
  const from = email.from ?? '';
  const text = `${subject}\n${body}`;

  const signal = stripDisclaimers(text);
  const event = EVENT_RULES.find((r) => r.patterns.some((p) => p.test(signal)))?.event ?? null;
  const isJobRelated = event !== null || JOB_HINTS.test(text);
  if (!isJobRelated) {
    return { isJobRelated: false, company: null, role: null, reqId: null, event: null, actionRequired: null, actionDeadline: null, summary: 'Not a job application email.' };
  }

  // Deadlines only matter when the email asks for something.
  const deadline = event === 'Assessment' || event === 'Interview' || event === 'Offer' ? findDeadline(body || subject, now) : null;
  return {
    isJobRelated: true,
    ...findJobFields(subject, body, from),
    reqId: findReqId(text),
    event,
    actionRequired: actionFor(event, deadline),
    actionDeadline: deadline,
    // Rules cannot tell which link is the test, so they only point to the email.
    actionItem: buildActionItem(email, { type: event === 'Assessment' ? 'assessment' : null, deadline, summary: null }),
    summary: event ? SUMMARIES[event] : 'Job-related update',
  };
}
