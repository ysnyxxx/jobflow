import type { Firestore } from 'firebase-admin/firestore';
import { runAutoTrack, type AutoTrackOutcome, type ParsedEmailItem } from '@/lib/autoTrackService';
import { parseEmailWithRules } from '@/lib/emailParser';
import { fromUnknown, pendingFromUnknown, toFirestore } from '@/lib/jobCodec';
import type { EmailInput, JobApplication, ParsedEmail, ParserKind, PendingSuggestion } from '@/types/job';
import { isAllowedEmail } from './auth';
import { GeminiError, isGeminiConfigured, parseEmailWithGemini } from './gemini';
import { fetchRecentJobEmails, GmailAuthError, gmailQuery, MAX_EMAILS_PER_RUN, type GmailEmail } from './gmail';

/*
 * Server-side Auto-Track run for one user's Gmail. Firestore layout (Admin SDK only):
 *   users/{uid}/private/gmail          refresh token + sync status (clients cannot read it)
 *   users/{uid}/processedEmails/{id}   Gmail message ids already handled, so runs are idempotent
 *   users/{uid}/jobs, users/{uid}/pending   the same collections the app uses
 *   gmailConnections/{uid}             index of connected users for the daily cron
 */

export interface SyncCounts {
  checked: number;
  updated: number;
  pendingAdded: number;
  skipped: number;
  /** Not parsed this run (Gemini rate limit or time budget); picked up again by the next sync. */
  deferred: number;
}

export interface GmailConnection {
  refreshToken: string;
  connectedEmail: string;
  connectedAt: string;
  lastSyncedAt?: string;
  lastResult?: SyncCounts;
  lastError?: string | null;
  needsReconnect?: boolean;
}

export const paths = {
  gmail: (uid: string) => `users/${uid}/private/gmail`,
  oauthState: (uid: string) => `users/${uid}/private/gmailOAuth`,
  processed: (uid: string) => `users/${uid}/processedEmails`,
  jobs: (uid: string) => `users/${uid}/jobs`,
  pending: (uid: string) => `users/${uid}/pending`,
  connections: 'gmailConnections',
};

/** Time for parsing in one run, leaving room for Gmail fetches and Firestore writes within maxDuration (60 s). */
export const DEFAULT_TIME_BUDGET_MS = 40_000;

export type Parse = (email: EmailInput) => Promise<{ parsed: ParsedEmail; parser: ParserKind }>;

/** Thrown by a Parse to leave an email for the next sync: it is not marked as processed. */
export class DeferEmail extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeferEmail';
  }
}

/** Gemini free tier: 15 requests per minute per model, so at least 4 s between calls. */
export const GEMINI_MIN_GAP_MS = 4_200;
const MAX_ATTEMPTS = 4;
let lastGeminiCall = 0; // shared by every run in this server instance

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const rules = (email: EmailInput) => ({ parsed: parseEmailWithRules(email), parser: 'rules' as const });

/**
 * Gemini, paced under the free-tier rate limit. A rate limit or overload waits as long as Google
 * asks and retries; if that would pass `deadline` (ms since epoch), the email is deferred to the
 * next sync instead of being parsed by the weaker rule parser. Rules are used only when Gemini is
 * not configured or fails permanently (no credit, unknown model, bad key).
 */
export function createGeminiParse({
  deadline = Number.POSITIVE_INFINITY,
  minGapMs = GEMINI_MIN_GAP_MS,
  sleep = sleepMs,
  clock = Date.now,
  gemini = parseEmailWithGemini,
  configured = isGeminiConfigured,
}: {
  deadline?: number;
  minGapMs?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
  gemini?: (email: EmailInput) => Promise<ParsedEmail>;
  configured?: () => boolean;
} = {}): Parse {
  return async (email) => {
    if (!configured()) return rules(email);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const wait = Math.max(0, lastGeminiCall + minGapMs - clock());
      if (clock() + wait > deadline) throw new DeferEmail('Out of time for this run.');
      if (wait) await sleep(wait);
      lastGeminiCall = clock();
      try {
        return { parsed: await gemini(email), parser: 'gemini' };
      } catch (err) {
        if (!(err instanceof GeminiError) || !err.transient) {
          console.warn('Gemini unavailable, using the rule-based parser:', err);
          return rules(email);
        }
        const backoff = err.retryAfterMs ?? 2_000 * attempt;
        if (attempt === MAX_ATTEMPTS || clock() + backoff > deadline) throw new DeferEmail(`Gemini busy (HTTP ${err.status}).`);
        await sleep(backoff);
      }
    }
    throw new DeferEmail('Gemini busy.');
  };
}

/** Gemini with no time limit (or rules when Gemini is not configured). */
export const defaultParse: Parse = createGeminiParse();

export interface InboxPlan {
  result: ReturnType<typeof runAutoTrack>;
  /** Outcome per newly handled message id, to record in processedEmails. */
  processed: { messageId: string; outcome: AutoTrackOutcome['kind']; jobId?: string }[];
  counts: SyncCounts;
}

/** Pure planning step: skips handled messages, parses the rest and runs Auto-Track. */
export async function planInboxSync(input: {
  jobs: JobApplication[];
  pending: PendingSuggestion[];
  emails: GmailEmail[];
  processedIds: Set<string>;
  parse: Parse;
  now?: string;
}): Promise<InboxPlan> {
  const fresh = input.emails.filter((e) => !input.processedIds.has(e.messageId));
  const items: ParsedEmailItem[] = [];
  let deferred = 0;
  for (const e of fresh) {
    const email = { id: `gmail-${e.messageId}`, subject: e.subject, from: e.from, body: e.body };
    try {
      const { parsed, parser } = await input.parse(email);
      items.push({ email, parsed, parser });
    } catch (err) {
      if (!(err instanceof DeferEmail)) throw err;
      deferred++; // not recorded as processed, so the next sync tries it again
    }
  }
  const result = runAutoTrack(input.jobs, input.pending, items, input.now);
  const processed = result.outcomes.map(({ item, outcome }) => ({
    messageId: item.email.id.replace(/^gmail-/, ''),
    outcome: outcome.kind,
    ...('jobId' in outcome ? { jobId: outcome.jobId } : {}),
  }));
  return {
    result,
    processed,
    counts: {
      checked: input.emails.length,
      updated: result.counts.updated,
      pendingAdded: result.counts.pending,
      skipped: input.emails.length - fresh.length + result.counts.ignored + result.counts.duplicates,
      deferred,
    },
  };
}

export async function readConnection(db: Firestore, uid: string): Promise<GmailConnection | null> {
  const snap = await db.doc(paths.gmail(uid)).get();
  const data = snap.data();
  return snap.exists && data && typeof data.refreshToken === 'string' ? (data as GmailConnection) : null;
}

export type UserSyncResult = ({ ok: true } & SyncCounts) | { ok: false; error: string; needsReconnect?: boolean };

/** Fetches, parses and applies one user's recent job emails, then records the outcome. */
/**
 * `lookbackDays` and `maxEmails` default to the daily run's 3 days and 20 emails. Parsing stops
 * after `timeBudgetMs` (inside the route's 60 s limit); emails left over are deferred to the next sync.
 */
export async function syncUserGmail(
  db: Firestore,
  uid: string,
  parse?: Parse,
  {
    lookbackDays = 3,
    maxEmails = MAX_EMAILS_PER_RUN,
    timeBudgetMs = DEFAULT_TIME_BUDGET_MS,
  }: { lookbackDays?: number; maxEmails?: number; timeBudgetMs?: number } = {},
): Promise<UserSyncResult> {
  const deadline = Date.now() + timeBudgetMs;
  parse ??= createGeminiParse({ deadline });
  const conn = await readConnection(db, uid);
  if (!conn) return { ok: false, error: 'Gmail is not connected.' };
  if (!isAllowedEmail(conn.connectedEmail)) return { ok: false, error: 'This Gmail account is no longer on GEMINI_ALLOWED_EMAILS.' };

  const connRef = db.doc(paths.gmail(uid));
  let emails: GmailEmail[];
  try {
    emails = await fetchRecentJobEmails(conn.refreshToken, gmailQuery(lookbackDays), maxEmails);
  } catch (err) {
    const needsReconnect = err instanceof GmailAuthError;
    const error = err instanceof Error ? err.message : 'Could not read Gmail.';
    await connRef.set({ lastError: error, needsReconnect }, { merge: true });
    return { ok: false, error, needsReconnect };
  }

  const processedCol = db.collection(paths.processed(uid));
  const processedSnaps = emails.length ? await db.getAll(...emails.map((e) => processedCol.doc(e.messageId))) : [];
  const processedIds = new Set(processedSnaps.filter((s) => s.exists).map((s) => s.id));

  const [jobSnap, pendingSnap] = await Promise.all([db.collection(paths.jobs(uid)).get(), db.collection(paths.pending(uid)).get()]);
  const jobs = jobSnap.docs.map((d) => fromUnknown(d.id, d.data())).filter((j): j is JobApplication => j !== null);
  const pending = pendingSnap.docs.map((d) => pendingFromUnknown(d.id, d.data())).filter((p): p is PendingSuggestion => p !== null);

  const now = new Date().toISOString();
  const plan = await planInboxSync({ jobs, pending, emails, processedIds, parse, now });

  // At most maxEmails (20 by default) per run, so everything fits one batch (limit 500 writes).
  const batch = db.batch();
  for (const job of plan.result.changedJobs) batch.set(db.collection(paths.jobs(uid)).doc(job.id), toFirestore(job));
  for (const p of plan.result.newPending) batch.set(db.collection(paths.pending(uid)).doc(p.id), toFirestore(p));
  for (const p of plan.processed) batch.set(processedCol.doc(p.messageId), toFirestore({ processedAt: now, outcome: p.outcome, jobId: p.jobId }));
  batch.set(connRef, { lastSyncedAt: now, lastResult: plan.counts, lastError: null, needsReconnect: false }, { merge: true });
  await batch.commit();

  return { ok: true, ...plan.counts };
}
