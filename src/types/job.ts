export type JobStatus =
  | 'To Apply'
  | 'Applied'
  | 'Assessment'
  | 'Interview'
  | 'Offer'
  | 'On Hold'
  | 'Rejected';

export const JOB_STATUSES: readonly JobStatus[] = [
  'To Apply',
  'Applied',
  'Assessment',
  'Interview',
  'Offer',
  'On Hold',
  'Rejected',
] as const;

export interface JobApplication extends AutoTrackFields {
  id: string;
  company: string;
  role: string;
  reqId?: string;
  location: string;
  /** 1.0 to 5.0 match score; null = not scored yet (e.g. a job created from an email). */
  score: number | null;
  status: JobStatus;
  url?: string;
  notes?: string;
  appliedAt?: string; // YYYY-MM-DD
  /** Interview day, with the time when known: YYYY-MM-DD or YYYY-MM-DDTHH:mm. */
  interviewAt?: string;
  /** The Sheet's Category, e.g. "QA / Test Automation". */
  category?: string;
  updatedAt: string; // ISO timestamp
}

/** Fields a user can edit in the form; id, updatedAt and Auto-Track fields are managed by the app. */
export type JobInput = Omit<JobApplication, 'id' | 'updatedAt' | keyof AutoTrackFields>;

export function isJobStatus(value: unknown): value is JobStatus {
  return typeof value === 'string' && (JOB_STATUSES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Auto-Track
// ---------------------------------------------------------------------------

/** Statuses an email can move a job to. "To Apply" never comes from an email. */
export type EmailEvent = Exclude<JobStatus, 'To Apply'>;
export const EMAIL_EVENTS: readonly EmailEvent[] = ['Applied', 'Assessment', 'Interview', 'Offer', 'On Hold', 'Rejected'] as const;

export function isEmailEvent(value: unknown): value is EmailEvent {
  return typeof value === 'string' && (EMAIL_EVENTS as readonly string[]).includes(value);
}

export type ActivitySource = 'manual' | 'email_ai' | 'csv' | 'sheet';

export interface ActivityLogEntry {
  id: string;
  source: ActivitySource;
  /** Short label, e.g. "Assessment" or "Status changed". */
  event: string;
  summary: string;
  timestamp: string; // ISO timestamp
  emailSubject?: string;
  /** When the email arrived; `timestamp` is when it was synced. */
  emailDate?: string;
  /** Stable id of the email that produced this entry, used to skip duplicates. */
  emailId?: string;
  fromStatus?: JobStatus;
  toStatus?: JobStatus;
  /** The sender's company domain, used to match later emails. */
  emailDomain?: string;
  /** What an email's status change replaced, so undo can bring it back. */
  before?: Pick<JobApplication, 'lastEventSummary' | 'actionRequired' | 'actionDeadline' | 'lastAutoUpdatedAt' | 'interviewAt'>;
  /** This entry is the undo of a status change. */
  undo?: boolean;
}

/** Fields maintained by Auto-Track. Editing the form never clears them. */
export interface AutoTrackFields {
  lastEventSummary?: string;
  actionRequired?: string;
  actionDeadline?: string; // YYYY-MM-DD
  lastAutoUpdatedAt?: string; // ISO timestamp
  activityLog?: ActivityLogEntry[];
  /** The Notes cell from Google Sheets at the last sync, so notes added in JobFlow can be told apart and kept. */
  sheetNotes?: string;
  /** The row's status at the last sync. A Sheet status is applied only when it changes. Set = this job is in the Sheet. */
  sheetStatus?: JobStatus;
  /** Day of the last follow-up email the user sent, YYYY-MM-DD. */
  followedUpAt?: string;
}

export interface EmailInput {
  subject: string;
  from: string;
  body: string;
  receivedAt?: string | null; // ISO timestamp
}

/** Structured result of parsing one email, from Gemini or the rule-based fallback. */
export interface ParsedEmail {
  isJobRelated: boolean;
  company: string | null;
  role: string | null;
  reqId: string | null;
  event: EmailEvent | null;
  actionRequired: string | null;
  actionDeadline: string | null; // YYYY-MM-DD
  /** Date of a live interview, with the time when stated. */
  interviewAt?: string | null;
  summary: string;
}

export type ParserKind = 'gemini' | 'rules';

/** A job-related email that matched no tracked job, waiting for the user to add or link it. */
export interface PendingSuggestion {
  id: string;
  emailId: string;
  email: { subject: string; from: string; receivedAt?: string };
  parsed: ParsedEmail;
  parser: ParserKind;
  createdAt: string; // ISO timestamp
}
