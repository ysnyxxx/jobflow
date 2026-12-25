import type { ActivityLogEntry, JobApplication } from '@/types/job';
import { appendLog } from './autoTrackService';
import { restoreInterviewEvent } from './interview';

/** The latest status change, when it can still be undone: it set the current status and is not itself an undo. */
export function undoableChange(job: JobApplication): ActivityLogEntry | null {
  const last = job.activityLog?.findLast((e) => e.fromStatus && e.toStatus);
  return last && !last.undo && last.toStatus === job.status ? last : null;
}

/**
 * Puts the status back to what it was before the latest change. An email's to-do and summary go
 * with it, and the ones they replaced come back. The same email or Sheet cell does not apply the
 * change again: emails are handled once, and a Sheet status counts only when the cell changes.
 */
export function undoStatusChange(job: JobApplication, now: string = new Date().toISOString()): JobApplication | null {
  const entry = undoableChange(job);
  if (!entry) return null;
  const fromEmail = entry.source === 'email_ai' && job.lastAutoUpdatedAt === entry.timestamp;
  return {
    ...job,
    ...(fromEmail
      ? {
          lastEventSummary: entry.before?.lastEventSummary,
          actionRequired: entry.before?.actionRequired,
          actionDeadline: entry.before?.actionDeadline,
          actionItem: entry.before?.actionItem,
          lastAutoUpdatedAt: entry.before?.lastAutoUpdatedAt,
          interviewAt: entry.before ? entry.before.interviewAt : job.interviewAt,
          interviewEvent: restoreInterviewEvent(job.interviewEvent, entry.before?.interviewEvent),
        }
      : {}),
    status: entry.fromStatus!,
    appliedAt: entry.fromStatus === 'To Apply' ? undefined : job.appliedAt,
    // Changes made before JobFlow started remembering the Sheet's status.
    sheetStatus: job.sheetStatus ?? (entry.source === 'sheet' ? entry.toStatus : undefined),
    updatedAt: now,
    activityLog: appendLog(job, {
      source: 'manual',
      event: 'Undone',
      summary: `Undid the change to ${entry.toStatus}`,
      timestamp: now,
      fromStatus: entry.toStatus,
      toStatus: entry.fromStatus,
      undo: true,
    }),
  };
}
