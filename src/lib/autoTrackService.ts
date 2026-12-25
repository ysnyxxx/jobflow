import type {
  ActivityLogEntry,
  AutoTrackFields,
  EmailEvent,
  EmailInput,
  JobApplication,
  JobInput,
  JobStatus,
  ParsedEmail,
  ParserKind,
  PendingSuggestion,
} from '@/types/job';
import { dayOf } from './dates';
import { mergeActionItem } from './emailLinks';
import { jobsAtSenderDomain, senderDomain } from './emailDomain';
import { newId } from './ids';
import { interviewFor, mergeInterviewEvent, whenOf } from './interview';

/*
 * Auto-Track core: match a parsed email to a tracked job and apply it. Pure functions with no
 * storage access, so the browser (Sync Center) and the server (daily Gmail sync) share them.
 */

const MAX_LOG_ENTRIES = 50;

/** Pipeline order. On Hold and Rejected sit outside it. */
const RANK: Partial<Record<JobStatus, number>> = { 'To Apply': 0, Applied: 1, Assessment: 2, Interview: 3, Offer: 4 };

/**
 * Should this email change the job's status? Offers and rejections always apply; other events
 * only move a job forward, so a late "application received" email never undoes an interview.
 */
export function shouldChangeStatus(current: JobStatus, event: EmailEvent | null): boolean {
  if (!event || event === current) return false;
  if (event === 'Rejected' || event === 'Offer') return true;
  if (current === 'Rejected' || current === 'Offer') return false;
  if (event === 'On Hold') return true;
  if (current === 'On Hold') return true; // the process resumed
  return (RANK[event] ?? 0) > (RANK[current] ?? 0);
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

const COMPANY_SUFFIX = /\b(?:inc|llc|ltd|limited|corp|corporation|co|company|plc|pte|sdn|bhd|berhad|gmbh|group|holdings)\b/g;
const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'in', 'at', 'to', 'with', 'role', 'position', 'opening']);

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function normCompany(value: string): string {
  return normalize(value).replace(COMPANY_SUFFIX, '').replace(/\s+/g, ' ').trim();
}

function compact(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function companiesMatch(a: string, b: string): boolean {
  const x = normCompany(a);
  const y = normCompany(b);
  if (!x || !y) return false;
  if (x === y || compact(x) === compact(y)) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && (` ${long} `.includes(` ${short} `) || compact(long).startsWith(compact(short)));
}

function words(value: string): Set<string> {
  return new Set(normalize(value).split(' ').filter((w) => w && !STOP_WORDS.has(w)));
}

/** 0–1 similarity between two job titles. */
export function roleSimilarity(a: string, b: string): number {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.9;
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / new Set([...wa, ...wb]).size;
}

function textContains(haystack: string, needle: string): boolean {
  const n = normalize(needle);
  return n.length >= 3 && ` ${normalize(haystack)} `.includes(` ${n} `);
}

export type MatchReason = 'reqId' | 'company+role' | 'company' | 'domain';

export interface JobMatch {
  job: JobApplication;
  by: MatchReason;
}

/**
 * Matching order:
 * 1. Req ID: the parsed Req ID, or any tracked Req ID that appears in the email.
 * 2. Company + role: the company and the closest role title. The parsed company wins; a company
 *    merely named in the email counts only when none was parsed, because job-board emails list
 *    other employers' jobs under "jobs you might like". Two equally close roles are a tie, and a
 *    tie is left for Pending review rather than guessed.
 * 3. Company alone, when the user has exactly one active role at that company.
 * 4. Sender domain + role, when the company name in the email matches no tracked job.
 */
export function matchJob(jobs: JobApplication[], parsed: ParsedEmail, email: EmailInput): JobMatch | null {
  const text = `${email.from}\n${email.subject}\n${email.body}`;

  if (parsed.reqId) {
    const hit = jobs.find((j) => j.reqId && compact(j.reqId) === compact(parsed.reqId!));
    if (hit) return { job: hit, by: 'reqId' };
  }
  const compactText = compact(text);
  const byText = jobs.find((j) => j.reqId && compact(j.reqId).length >= 4 && compactText.includes(compact(j.reqId)));
  if (byText) return { job: byText, by: 'reqId' };

  const candidates = parsed.company
    ? jobs.filter((j) => companiesMatch(j.company, parsed.company!))
    : jobs.filter((j) => textContains(text, j.company));
  if (!candidates.length) return matchByDomain(jobs, parsed, email);

  const role = parsed.role;
  if (role) {
    const [best, next] = candidates
      .map((job) => ({ job, score: roleSimilarity(job.role, role) }))
      .sort((a, b) => b.score - a.score);
    if (best.score >= 0.5) {
      if (next && next.score === best.score) return null;
      return { job: best.job, by: 'company+role' };
    }
  } else {
    // No parsed role: a role title quoted in the email still identifies the job.
    const named = candidates.filter((j) => textContains(text, j.role));
    if (named.length === 1) return { job: named[0], by: 'company+role' };
  }

  const active = candidates.filter((j) => j.status !== 'Rejected');
  if (active.length === 1) return { job: active[0], by: 'company' };
  if (candidates.length === 1) return { job: candidates[0], by: 'company' };
  return null;
}

/**
 * The sender's domain plus the role: "hr@konicaminolta.com" about "Odoo Developer" is the tracked
 * Odoo Developer job at Konica Minolta. A tie, or a role that is not tracked there, is no match.
 */
export function matchByDomain(jobs: JobApplication[], parsed: Pick<ParsedEmail, 'company' | 'role'>, email: Pick<EmailInput, 'from' | 'subject'>): JobMatch | null {
  const found = jobsAtSenderDomain(jobs, email.from);
  // An email that names another company outweighs a domain known only from earlier emails or links.
  if (!found || (found.by === 'history' && parsed.company)) return null;
  if (parsed.role) {
    const role = parsed.role;
    const [best, next] = found.jobs.map((job) => ({ job, score: roleSimilarity(job.role, role) })).sort((a, b) => b.score - a.score);
    const close = best.score >= (found.by === 'name' ? 0.5 : 0.8);
    return close && next?.score !== best.score ? { job: best.job, by: 'domain' } : null;
  }
  const named = found.jobs.filter((j) => textContains(email.subject, j.role));
  if (named.length === 1) return { job: named[0], by: 'domain' };
  const active = found.jobs.filter((j) => j.status !== 'Rejected');
  return active.length === 1 ? { job: active[0], by: 'domain' } : null;
}

// ---------------------------------------------------------------------------
// Applying an email to a job
// ---------------------------------------------------------------------------

/** FNV-1a hash, so the same email processed twice gets the same id. */
export function emailIdFor(email: EmailInput): string {
  let h = 0x811c9dc5;
  const s = `${email.from}\u0000${email.subject}\u0000${email.body}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `email-${(h >>> 0).toString(36)}`;
}

export function hasProcessed(job: JobApplication, emailId: string): boolean {
  return Boolean(job.activityLog?.some((e) => e.emailId === emailId));
}

export function appendLog(job: Pick<JobApplication, 'activityLog'>, entry: Omit<ActivityLogEntry, 'id'>): ActivityLogEntry[] {
  const log = [...(job.activityLog ?? []), { id: newId(), ...entry }];
  return log.slice(-MAX_LOG_ENTRIES);
}

export interface StatusChange {
  from: JobStatus;
  to: JobStatus;
}

export function applyParsedEmail(
  job: JobApplication,
  parsed: ParsedEmail,
  email: EmailInput & { id: string },
  now: string = new Date().toISOString(),
): { job: JobApplication; statusChange: StatusChange | null } {
  const change = shouldChangeStatus(job.status, parsed.event);
  const status = change && parsed.event ? parsed.event : job.status;

  let actionRequired = job.actionRequired;
  let actionDeadline = job.actionDeadline;
  if (parsed.actionRequired) {
    actionRequired = parsed.actionRequired;
    actionDeadline = parsed.actionDeadline ?? undefined;
  } else if (change || parsed.event === 'Rejected') {
    // The previous to-do belongs to an earlier stage.
    actionRequired = undefined;
    actionDeadline = undefined;
  }

  let actionItem = job.actionItem;
  if (parsed.actionItem) actionItem = mergeActionItem(job.actionItem, parsed.actionItem);
  else if (change || parsed.event === 'Rejected') actionItem = undefined;

  let interviewAt = parsed.interviewAt ?? job.interviewAt;
  let interviewEvent = job.interviewEvent;
  if (parsed.interviewEvent) {
    interviewEvent = mergeInterviewEvent(interviewFor({ ...job, status: 'Interview' }), parsed.interviewEvent, email.receivedAt ?? now);
    interviewAt = whenOf(interviewEvent);
  }

  const updated: JobApplication = {
    ...job,
    status,
    lastEventSummary: parsed.summary,
    // The confirmation's date stands in for a missing application date.
    appliedAt: job.appliedAt ?? (parsed.event === 'Applied' ? (dayOf(email.receivedAt ?? now) ?? undefined) : undefined),
    interviewAt,
    interviewEvent,
    actionRequired,
    actionDeadline,
    actionItem,
    lastAutoUpdatedAt: now,
    updatedAt: now,
    activityLog: appendLog(job, {
      source: 'email_ai',
      event: parsed.event ?? 'Update',
      summary: parsed.summary,
      timestamp: now,
      emailSubject: email.subject || undefined,
      emailId: email.id,
      emailDate: email.receivedAt ?? undefined,
      emailDomain: senderDomain(email.from) ?? undefined,
      ...(change
        ? {
            fromStatus: job.status,
            toStatus: status,
            before: {
              lastEventSummary: job.lastEventSummary,
              actionRequired: job.actionRequired,
              actionDeadline: job.actionDeadline,
              actionItem: job.actionItem,
              lastAutoUpdatedAt: job.lastAutoUpdatedAt,
              interviewAt: job.interviewAt,
              interviewEvent: job.interviewEvent,
            },
          }
        : {}),
    }),
  };
  return { job: updated, statusChange: change ? { from: job.status, to: status } : null };
}

// ---------------------------------------------------------------------------
// Running a batch of emails
// ---------------------------------------------------------------------------

export interface ParsedEmailItem {
  email: EmailInput & { id: string };
  parsed: ParsedEmail;
  parser: ParserKind;
}

export type AutoTrackOutcome =
  | { kind: 'updated'; jobId: string; company: string; role: string; matchedBy: MatchReason; statusChange: StatusChange | null }
  | { kind: 'duplicate'; jobId: string; company: string; role: string }
  | { kind: 'pending'; pendingId: string }
  | { kind: 'ignored' };

export interface AutoTrackResult {
  /** Final version of every job that changed. */
  changedJobs: JobApplication[];
  newPending: PendingSuggestion[];
  outcomes: { item: ParsedEmailItem; outcome: AutoTrackOutcome }[];
  counts: { updated: number; statusChanges: number; pending: number; ignored: number; duplicates: number };
}

export function runAutoTrack(
  jobs: JobApplication[],
  existingPending: PendingSuggestion[],
  items: ParsedEmailItem[],
  now: string = new Date().toISOString(),
): AutoTrackResult {
  const current = new Map(jobs.map((j) => [j.id, j]));
  const changed = new Map<string, JobApplication>();
  const pendingIds = new Set(existingPending.map((p) => p.emailId));
  const newPending: PendingSuggestion[] = [];
  const outcomes: AutoTrackResult['outcomes'] = [];
  const counts = { updated: 0, statusChanges: 0, pending: 0, ignored: 0, duplicates: 0 };

  for (const item of items) {
    const { parsed, email } = item;
    if (!parsed.isJobRelated) {
      counts.ignored++;
      outcomes.push({ item, outcome: { kind: 'ignored' } });
      continue;
    }
    const match = matchJob([...current.values()], parsed, email);
    if (match) {
      if (hasProcessed(match.job, email.id)) {
        counts.duplicates++;
        outcomes.push({ item, outcome: { kind: 'duplicate', jobId: match.job.id, company: match.job.company, role: match.job.role } });
        continue;
      }
      const { job, statusChange } = applyParsedEmail(match.job, parsed, email, now);
      current.set(job.id, job);
      changed.set(job.id, job);
      counts.updated++;
      if (statusChange) counts.statusChanges++;
      outcomes.push({ item, outcome: { kind: 'updated', jobId: job.id, company: job.company, role: job.role, matchedBy: match.by, statusChange } });
      continue;
    }
    if (pendingIds.has(email.id)) {
      counts.duplicates++;
      outcomes.push({ item, outcome: { kind: 'ignored' } });
      continue;
    }
    const suggestion: PendingSuggestion = {
      id: newId(),
      emailId: email.id,
      email: { subject: email.subject, from: email.from, receivedAt: email.receivedAt ?? undefined },
      parsed,
      parser: item.parser,
      createdAt: now,
    };
    pendingIds.add(email.id);
    newPending.push(suggestion);
    counts.pending++;
    outcomes.push({ item, outcome: { kind: 'pending', pendingId: suggestion.id } });
  }

  return { changedJobs: [...changed.values()], newPending, outcomes, counts };
}

/**
 * Would adding this job create a duplicate? Stricter than matchJob: same Req ID, or the same
 * company with (nearly) the same role. A different role at a company you track is not a duplicate.
 */
export function findDuplicateJob(jobs: JobApplication[], input: Pick<JobInput, 'company' | 'role' | 'reqId'>): JobApplication | null {
  if (input.reqId) {
    const byReq = jobs.find((j) => j.reqId && compact(j.reqId) === compact(input.reqId!));
    if (byReq) return byReq;
  }
  return jobs.find((j) => companiesMatch(j.company, input.company) && roleSimilarity(j.role, input.role) >= 0.8) ?? null;
}

export interface BatchAddPlan {
  /** Suggestions to add, each with the job to create. */
  toAdd: { suggestion: PendingSuggestion; job: JobApplication }[];
  /** Suggestions left in Pending review because the job already exists (or is added earlier in this batch). */
  duplicates: { suggestion: PendingSuggestion; existing: JobApplication }[];
}

/** Plans "Add selected as new jobs": oldest email first, de-duplicated against jobs and each other. */
export function planBatchAdd(
  jobs: JobApplication[],
  suggestions: PendingSuggestion[],
  build: (s: PendingSuggestion) => JobApplication,
): BatchAddPlan {
  const known = [...jobs];
  const plan: BatchAddPlan = { toAdd: [], duplicates: [] };
  for (const s of [...suggestions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const input = jobInputFromSuggestion(s);
    const existing = findDuplicateJob(known, input) ?? matchByDomain(known, s.parsed, s.email)?.job;
    if (existing) {
      plan.duplicates.push({ suggestion: s, existing });
      continue;
    }
    const job = build(s);
    known.push(job);
    plan.toAdd.push({ suggestion: s, job });
  }
  return plan;
}

/** A new job built from an unmatched suggestion: unscored until the user (or the Sheet) gives a score. */
export function jobInputFromSuggestion(s: PendingSuggestion): JobInput {
  return {
    company: s.parsed.company ?? 'Unknown company',
    role: s.parsed.role ?? 'Unknown role',
    reqId: s.parsed.reqId ?? undefined,
    location: 'Not specified',
    score: null,
    status: s.parsed.event ?? 'Applied',
    notes: `Added by Auto-Track from "${s.email.subject}".`,
    appliedAt: (s.parsed.event ?? 'Applied') === 'Applied' ? (dayOf(s.email.receivedAt ?? s.createdAt) ?? undefined) : undefined,
    interviewAt: s.parsed.interviewAt ?? undefined,
  };
}

export function autoFieldsFromSuggestion(s: PendingSuggestion, now: string): AutoTrackFields {
  return {
    lastEventSummary: s.parsed.summary,
    actionRequired: s.parsed.actionRequired ?? undefined,
    actionDeadline: s.parsed.actionDeadline ?? undefined,
    actionItem: s.parsed.actionItem ?? undefined,
    interviewEvent: s.parsed.interviewEvent ?? undefined,
    lastAutoUpdatedAt: now,
    activityLog: appendLog({}, {
      source: 'email_ai',
      event: s.parsed.event ?? 'Update',
      summary: `${s.parsed.summary} (added from Pending review)`,
      timestamp: now,
      emailSubject: s.email.subject || undefined,
      emailId: s.emailId,
      emailDate: s.email.receivedAt,
      emailDomain: senderDomain(s.email.from) ?? undefined,
    }),
  };
}

/** Picks the Auto-Track fields off a job, so a form save can keep them. */
export function pickAutoFields(job: JobApplication | undefined): AutoTrackFields {
  if (!job) return {};
  const { lastEventSummary, actionRequired, actionDeadline, actionItem, interviewEvent, lastAutoUpdatedAt, activityLog, sheetNotes, sheetStatus, followedUpAt } = job;
  return { lastEventSummary, actionRequired, actionDeadline, actionItem, interviewEvent, lastAutoUpdatedAt, activityLog, sheetNotes, sheetStatus, followedUpAt };
}
