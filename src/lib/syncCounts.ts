/**
 * Result of one Gmail sync, shared by the server and the Sync Center. Every scanned email lands in
 * exactly one of the groups below `checked`, so nothing can disappear silently. Fields are optional
 * where results saved by an older version do not have them.
 */
export interface SyncCounts {
  /** Emails scanned: the Gmail search plus those queued by earlier runs. */
  checked: number;
  /** Applied to a tracked job. */
  updated: number;
  /** Added to Pending review. */
  pendingAdded: number;
  /** Handled by an earlier sync. */
  known?: number;
  /** Dropped by the pre-filter (job alerts, newsletters, login codes). */
  filtered?: number;
  /** Read, but not about an application. */
  ignored?: number;
  /** Not reached in this run; queued for the next one. */
  deferred?: number;
  /** Tried and failed; queued and tried again by the next run. */
  failed?: number;
  /** How many were parsed by keyword rules because Gemini could not be used. */
  rulesUsed?: number;
  /** Why emails failed or rules were used, in words for the user. */
  warning?: string | null;
}

/** "12 scanned · 3 updated · 1 to review", for the toast. */
export function syncSummary(c: SyncCounts): string {
  const parts = [`${c.checked} scanned`, `${c.updated} updated`, `${c.pendingAdded} to review`];
  if (c.deferred) parts.push(`${c.deferred} queued`);
  if (c.failed) parts.push(`${c.failed} failed`);
  return parts.join(' · ');
}
