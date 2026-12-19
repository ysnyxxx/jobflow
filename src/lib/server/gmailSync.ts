import type { Firestore } from 'firebase-admin/firestore';
import { runAutoTrack, type AutoTrackOutcome, type ParsedEmailItem } from '@/lib/autoTrackService';
import { parseEmailWithRules } from '@/lib/emailParser';
import { fromUnknown, pendingFromUnknown, toFirestore } from '@/lib/jobCodec';
import type { EmailInput, JobApplication, ParsedEmail, ParserKind, PendingSuggestion } from '@/types/job';
import { isAllowedEmail } from './auth';
import { isGeminiConfigured, parseEmailWithGemini } from './gemini';
import { fetchRecentJobEmails, GmailAuthError, type GmailEmail } from './gmail';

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

export type Parse = (email: EmailInput) => Promise<{ parsed: ParsedEmail; parser: ParserKind }>;

/** Gemini when configured, else (or on any Gemini error, e.g. a rate limit) the rule-based parser. */
export const defaultParse: Parse = async (email) => {
  if (isGeminiConfigured()) {
    try {
      return { parsed: await parseEmailWithGemini(email), parser: 'gemini' };
    } catch (err) {
      console.warn('Gemini parse failed, using rules:', err);
    }
  }
  return { parsed: parseEmailWithRules(email), parser: 'rules' };
};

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
  for (const e of fresh) {
    const email = { id: `gmail-${e.messageId}`, subject: e.subject, from: e.from, body: e.body };
    const { parsed, parser } = await input.parse(email);
    items.push({ email, parsed, parser });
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
export async function syncUserGmail(db: Firestore, uid: string, parse: Parse = defaultParse): Promise<UserSyncResult> {
  const conn = await readConnection(db, uid);
  if (!conn) return { ok: false, error: 'Gmail is not connected.' };
  if (!isAllowedEmail(conn.connectedEmail)) return { ok: false, error: 'This Gmail account is no longer on GEMINI_ALLOWED_EMAILS.' };

  const connRef = db.doc(paths.gmail(uid));
  let emails: GmailEmail[];
  try {
    emails = await fetchRecentJobEmails(conn.refreshToken);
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

  // At most 20 emails per run, so everything fits one batch (limit 500 writes).
  const batch = db.batch();
  for (const job of plan.result.changedJobs) batch.set(db.collection(paths.jobs(uid)).doc(job.id), toFirestore(job));
  for (const p of plan.result.newPending) batch.set(db.collection(paths.pending(uid)).doc(p.id), toFirestore(p));
  for (const p of plan.processed) batch.set(processedCol.doc(p.messageId), toFirestore({ processedAt: now, outcome: p.outcome, jobId: p.jobId }));
  batch.set(connRef, { lastSyncedAt: now, lastResult: plan.counts, lastError: null, needsReconnect: false }, { merge: true });
  await batch.commit();

  return { ok: true, ...plan.counts };
}
