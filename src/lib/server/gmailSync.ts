import { gmailThreadUrl } from '@/lib/emailLinks';
import type { Firestore } from 'firebase-admin/firestore';
import { runAutoTrack, type AutoTrackOutcome, type ParsedEmailItem } from '@/lib/autoTrackService';
import { parseEmailWithRules } from '@/lib/emailParser';
import { prefilterEmail } from '@/lib/emailPrefilter';
import { fromUnknown, pendingFromUnknown, toFirestore } from '@/lib/jobCodec';
import type { SyncCounts } from '@/lib/syncCounts';
import type { EmailInput, JobApplication, ParsedEmail, ParserKind, PendingSuggestion } from '@/types/job';
import { isAllowedEmail } from './auth';
import { GeminiError, isGeminiConfigured, parseEmailsWithGemini } from './gemini';
import { fetchEmails, GmailAuthError, gmailQuery, isGmailRateLimit, listJobEmailIds, MAX_EMAILS_PER_RUN, type FetchedEmails, type GmailEmail } from './gmail';

/*
 * Server-side Auto-Track run for one user's Gmail. Firestore layout (Admin SDK only):
 *   users/{uid}/private/gmail          refresh token + sync status (clients cannot read it)
 *   users/{uid}/processedEmails/{id}   Gmail message ids already handled, so runs are idempotent
 *   users/{uid}/jobs, users/{uid}/pending   the same collections the app uses
 *   gmailConnections/{uid}             index of connected users for the daily cron
 */

export interface GmailConnection {
  refreshToken: string;
  connectedEmail: string;
  connectedAt: string;
  lastSyncedAt?: string;
  lastResult?: SyncCounts;
  lastError?: string | null;
  needsReconnect?: boolean;
  /** Message ids queued or failed in earlier runs, oldest first. They stay queued even after they leave the search window. */
  backlog?: string[];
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

export type ParseOutcome =
  | { kind: 'parsed'; parsed: ParsedEmail; parser: ParserKind }
  /** Not reached: no time left. */
  | { kind: 'deferred' }
  /** Tried, but Gemini stayed unavailable. */
  | { kind: 'failed' };

export interface ParseResult {
  /** One outcome per email, in the same order. */
  outcomes: ParseOutcome[];
  /** Why emails failed or fell back to rules, in words for the user. */
  warning: string | null;
}

export type Parse = (emails: EmailInput[]) => Promise<ParseResult>;

/** Gemini free tier: 15 requests per minute per model, so at least 4 s between calls. */
export const GEMINI_MIN_GAP_MS = 4_200;
export const GEMINI_BATCH_SIZE = 8;
export const MAX_ATTEMPTS = 4;
const BACKOFF_BASE_MS = 2_000;
/** Do not start a call with less time than this left, and never wait longer than MAX_CALL_MS for one. */
const MIN_CALL_MS = 8_000;
const MAX_CALL_MS = 30_000;
let lastGeminiCall = 0; // shared by every run in this server instance

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function busyReason(status?: number): string {
  if (status === 429) return 'Gemini rate limit reached.';
  return status === 504 ? 'Gemini did not answer in time.' : 'Gemini was overloaded.';
}

/**
 * Parses emails with Gemini, several per request, paced under the free-tier rate limit.
 * - A rate limit, overload or timeout is retried with exponential backoff (2 s, 4 s, 8 s, or
 *   longer when Google asks). If it does not recover, that batch is `failed` and the rest are
 *   `deferred`; both are tried again by the next sync rather than read by the weaker rules.
 * - An unusable answer is retried in smaller batches; a single email Gemini cannot read uses rules.
 * - Rules are also used when Gemini is not configured or rejects the request (bad key or model),
 *   and that is reported in `warning`.
 */
export function createGeminiParse({
  deadline = Number.POSITIVE_INFINITY,
  minGapMs = GEMINI_MIN_GAP_MS,
  batchSize = GEMINI_BATCH_SIZE,
  sleep = sleepMs,
  clock = Date.now,
  gemini = parseEmailsWithGemini,
  configured = isGeminiConfigured,
}: {
  /** Finish by this time (ms since epoch). */
  deadline?: number;
  minGapMs?: number;
  batchSize?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
  gemini?: (emails: EmailInput[], timeoutMs: number) => Promise<(ParsedEmail | null)[]>;
  configured?: () => boolean;
} = {}): Parse {
  return async (emails) => {
    const outcomes: ParseOutcome[] = emails.map(() => ({ kind: 'deferred' }));
    const warnings = new Set<string>();
    let stopped = false; // out of time, or Gemini stayed busy
    let rejected = !configured(); // no point in calling Gemini at all

    const applyRules = (indexes: number[]) => {
      for (const i of indexes) outcomes[i] = { kind: 'parsed', parsed: parseEmailWithRules(emails[i]), parser: 'rules' };
    };

    const run = async (indexes: number[]): Promise<void> => {
      if (rejected) return applyRules(indexes);
      const split = async (part: number[]) => {
        const half = Math.ceil(part.length / 2);
        await run(part.slice(0, half));
        if (part.length > half) await run(part.slice(half));
      };
      let busy: GeminiError | null = null;
      for (let attempt = 1; !stopped && attempt <= MAX_ATTEMPTS; attempt++) {
        const backoff = busy ? Math.max(busy.retryAfterMs ?? 0, BACKOFF_BASE_MS * 2 ** (attempt - 2)) : 0;
        const wait = Math.max(backoff, lastGeminiCall + minGapMs - clock(), 0);
        if (clock() + wait + MIN_CALL_MS > deadline) break;
        if (wait) await sleep(wait);
        lastGeminiCall = clock();
        try {
          const answers = await gemini(indexes.map((i) => emails[i]), Math.min(MAX_CALL_MS, deadline - clock()));
          const missing = indexes.filter((i, n) => {
            const parsed = answers[n];
            if (parsed) outcomes[i] = { kind: 'parsed', parsed, parser: 'gemini' };
            return !parsed;
          });
          if (missing.length && missing.length < indexes.length) await run(missing);
          else if (missing.length) await unusable(missing, split);
          return;
        } catch (err) {
          if (err instanceof GeminiError && err.transient) {
            busy = err;
            continue;
          }
          if (err instanceof GeminiError && err.status === undefined) return unusable(indexes, split);
          console.warn('Gemini unavailable, using the rule-based parser:', err);
          const code = err instanceof GeminiError ? ` (HTTP ${err.status})` : '';
          warnings.add(`Gemini rejected the request${code}, so keyword rules were used. Check GEMINI_API_KEY and GEMINI_MODEL.`);
          rejected = true;
          return applyRules(indexes);
        }
      }
      stopped = true;
      if (busy) {
        console.warn('Gemini stayed busy:', busy.message);
        warnings.add(busyReason(busy.status));
        for (const i of indexes) outcomes[i] = { kind: 'failed' };
      }
    };

    /** Gemini answered, but not in a usable way. */
    const unusable = async (indexes: number[], split: (part: number[]) => Promise<void>) => {
      if (indexes.length > 1) return split(indexes);
      warnings.add('Gemini could not read some emails, so keyword rules were used for them.');
      applyRules(indexes);
    };

    for (let i = 0; i < emails.length; i += batchSize) {
      await run(Array.from({ length: Math.min(batchSize, emails.length - i) }, (_, n) => i + n));
    }
    return { outcomes, warning: warnings.size ? [...warnings].join(' ') : null };
  };
}

export interface ParsedInbox {
  items: ParsedEmailItem[];
  /** Message ids per group. */
  filtered: string[];
  deferred: string[];
  failed: string[];
  rulesUsed: number;
  warning: string | null;
}

const EMAIL_ID_PREFIX = 'gmail-';

/** Pre-filters the emails and parses what is left. No reads or writes. */
export async function parseInbox({ emails, failed: unread }: Pick<FetchedEmails, 'emails' | 'failed'>, parse: Parse, account?: string | null): Promise<ParsedInbox> {
  const inbox: ParsedInbox = { items: [], filtered: [], deferred: [], failed: [...unread], rulesUsed: 0, warning: null };
  const relevant: GmailEmail[] = [];
  for (const e of emails) {
    if (prefilterEmail(e, account)) inbox.filtered.push(e.messageId);
    else relevant.push(e);
  }
  const inputs = relevant.map((e) => ({ id: `${EMAIL_ID_PREFIX}${e.messageId}`, subject: e.subject, from: e.from, body: e.body, receivedAt: e.receivedAt, links: e.links, gmailUrl: gmailThreadUrl(e.threadId, account) }));
  const { outcomes, warning } = inputs.length ? await parse(inputs) : { outcomes: [], warning: null };
  outcomes.forEach((o, i) => {
    if (o.kind === 'parsed') {
      inbox.items.push({ email: inputs[i], parsed: o.parsed, parser: o.parser });
      if (o.parser === 'rules') inbox.rulesUsed++;
    } else inbox[o.kind].push(relevant[i].messageId);
  });
  inbox.warning = [unread.length ? 'Gmail could not return some emails.' : null, warning].filter(Boolean).join(' ') || null;
  return inbox;
}

export interface InboxPlan {
  result: ReturnType<typeof runAutoTrack>;
  /** Outcome per newly handled message id, to record in processedEmails. */
  processed: { messageId: string; outcome: AutoTrackOutcome['kind'] | 'filtered'; jobId?: string }[];
  counts: SyncCounts;
}

/** Pure planning step: applies parsed emails to the jobs, skipping any handled in the meantime. */
export function planInboxSync(input: {
  jobs: JobApplication[];
  pending: PendingSuggestion[];
  inbox: ParsedInbox;
  processedIds: Set<string>;
  /** Scanned emails that were already handled or no longer exist, so were not read. */
  known?: number;
  now?: string;
}): InboxPlan {
  const { inbox } = input;
  const items = inbox.items.filter((i) => !input.processedIds.has(i.email.id.slice(EMAIL_ID_PREFIX.length)));
  const result = runAutoTrack(input.jobs, input.pending, items, input.now);
  const known = (input.known ?? 0) + inbox.items.length - items.length + result.counts.duplicates;
  return {
    result,
    processed: [
      ...inbox.filtered.map((messageId) => ({ messageId, outcome: 'filtered' as const })),
      ...result.outcomes.map(({ item, outcome }) => ({
        messageId: item.email.id.slice(EMAIL_ID_PREFIX.length),
        outcome: outcome.kind,
        ...('jobId' in outcome ? { jobId: outcome.jobId } : {}),
      })),
    ],
    counts: {
      checked: (input.known ?? 0) + inbox.items.length + inbox.filtered.length + inbox.deferred.length + inbox.failed.length,
      updated: result.counts.updated,
      pendingAdded: result.counts.pending,
      known,
      filtered: inbox.filtered.length,
      ignored: result.counts.ignored,
      deferred: inbox.deferred.length,
      failed: inbox.failed.length,
      rulesUsed: inbox.rulesUsed,
      warning: inbox.warning,
    },
  };
}

/** What to read, oldest first: emails queued earlier, then the search results (newest first from Gmail). */
export function inboxQueue(backlog: string[], listed: string[]): string[] {
  const inSearch = new Set(listed);
  return [...new Set([...backlog.filter((id) => !inSearch.has(id)), ...[...listed].reverse()])];
}

export async function readConnection(db: Firestore, uid: string): Promise<GmailConnection | null> {
  const snap = await db.doc(paths.gmail(uid)).get();
  const data = snap.data();
  return snap.exists && data && typeof data.refreshToken === 'string' ? (data as GmailConnection) : null;
}

export type UserSyncResult = ({ ok: true } & SyncCounts) | { ok: false; error: string; needsReconnect?: boolean };

const MAX_BACKLOG = 300;

/**
 * Fetches, parses and applies one user's recent job emails, then records the outcome.
 * `lookbackDays` and `maxEmails` bound one run. Parsing stops after `timeBudgetMs` (inside the
 * route's 60 s limit). Emails left over are queued by id, so the next sync reads them first.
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
  parse ??= createGeminiParse({ deadline: Date.now() + timeBudgetMs });
  const conn = await readConnection(db, uid);
  if (!conn) return { ok: false, error: 'Gmail is not connected.' };
  if (!isAllowedEmail(conn.connectedEmail)) return { ok: false, error: 'This Gmail account is no longer on GEMINI_ALLOWED_EMAILS.' };

  const connRef = db.doc(paths.gmail(uid));
  try {
    return { ok: true, ...(await syncInbox(db, uid, conn, parse, lookbackDays, maxEmails)) };
  } catch (err) {
    // Nothing was marked as handled, so the next sync starts again. The card shows why it failed.
    console.error('Gmail sync failed:', err);
    const needsReconnect = err instanceof GmailAuthError;
    const error = needsReconnect
      ? err.message
      : isGmailRateLimit(err)
        ? 'Gmail’s per-minute limit was reached, so nothing was changed. Wait a minute, then sync again.'
        : 'The last sync failed and changed nothing. It will be tried again on the next sync.';
    await connRef.set({ lastError: error, needsReconnect }, { merge: true });
    return { ok: false, error, needsReconnect };
  }
}

async function syncInbox(db: Firestore, uid: string, conn: GmailConnection, parse: Parse, lookbackDays: number, maxEmails: number): Promise<SyncCounts> {
  const processedCol = db.collection(paths.processed(uid));
  const handled = async (ids: string[]) =>
    new Set(ids.length ? (await db.getAll(...ids.map((id) => processedCol.doc(id)))).filter((d) => d.exists).map((d) => d.id) : []);

  const listed = await listJobEmailIds(conn.refreshToken, gmailQuery(lookbackDays));
  const queue = inboxQueue(Array.isArray(conn.backlog) ? conn.backlog : [], listed);
  const done = await handled(queue);
  const fresh = queue.filter((id) => !done.has(id));
  const later = fresh.slice(maxEmails);
  const fetched = await fetchEmails(conn.refreshToken, fresh.slice(0, maxEmails));
  const inbox = await parseInbox(fetched, parse, conn.connectedEmail);
  inbox.deferred.push(...later);

  // Parsing takes a while, so jobs are read only now, in the same transaction that writes them.
  // An edit made in the app meanwhile is therefore kept, and two syncs cannot apply an email twice.
  const jobsCol = db.collection(paths.jobs(uid));
  const pendingCol = db.collection(paths.pending(uid));
  const waiting = new Set([...inbox.deferred, ...inbox.failed]);
  return db.runTransaction(async (tx) => {
    const [jobSnap, pendingSnap] = await Promise.all([tx.get(jobsCol), tx.get(pendingCol)]);
    const ids = inbox.items.map((i) => i.email.id.slice(EMAIL_ID_PREFIX.length));
    const doneNow = ids.length ? await tx.getAll(...ids.map((id) => processedCol.doc(id))) : [];
    const now = new Date().toISOString();
    const plan = planInboxSync({
      jobs: jobSnap.docs.map((d) => fromUnknown(d.id, d.data())).filter((j): j is JobApplication => j !== null),
      pending: pendingSnap.docs.map((d) => pendingFromUnknown(d.id, d.data())).filter((p): p is PendingSuggestion => p !== null),
      inbox,
      processedIds: new Set(doneNow.filter((d) => d.exists).map((d) => d.id)),
      known: done.size + fetched.gone.length,
      now,
    });
    for (const job of plan.result.changedJobs) tx.set(jobsCol.doc(job.id), toFirestore(job));
    for (const p of plan.result.newPending) tx.set(pendingCol.doc(p.id), toFirestore(p));
    for (const p of plan.processed) tx.set(processedCol.doc(p.messageId), toFirestore({ processedAt: now, outcome: p.outcome, jobId: p.jobId }));
    tx.set(
      db.doc(paths.gmail(uid)),
      {
        lastSyncedAt: now,
        lastResult: plan.counts,
        lastError: null,
        needsReconnect: false,
        backlog: queue.filter((id) => waiting.has(id)).slice(0, MAX_BACKLOG),
      },
      { merge: true },
    );
    return plan.counts;
  });
}
