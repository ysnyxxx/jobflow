import { isJobStatus, type JobApplication, type JobStatus } from '@/types/job';
import { dayOf, daysBetween } from './dates';

/* What a job's activity log says about when it was applied to and when the employer replied. */

interface StageEvent {
  status: JobStatus;
  day: string | null;
}

/** An employer has replied once a job reaches one of these. An automatic confirmation is not a reply. */
const REPLIES: readonly JobStatus[] = ['Assessment', 'Interview', 'Offer', 'Rejected'];

/** Stages the job went through, without those that were undone or moved back. */
export function stageEvents(job: JobApplication): StageEvent[] {
  let events: StageEvent[] = [];
  for (const e of job.activityLog ?? []) {
    const status = e.toStatus ?? (e.source === 'email_ai' && isJobStatus(e.event) ? e.event : null);
    if (!status) continue;
    if (e.undo) {
      const i = events.findLastIndex((x) => x.status === e.fromStatus);
      if (i >= 0) events.splice(i, 1);
    } else {
      // Moving a job back to Applied by hand means the later stage never happened.
      if (e.toStatus === 'Applied' || e.toStatus === 'To Apply') events = events.filter((x) => !REPLIES.includes(x.status));
      events.push({ status, day: dayOf(e.emailDate ?? e.timestamp) });
    }
  }
  return events;
}

const firstDay = (events: StageEvent[], match: (s: JobStatus) => boolean): string | null =>
  events.flatMap((e) => (match(e.status) && e.day ? [e.day] : [])).sort()[0] ?? null;

/** The day of applying: the recorded date, or else when the confirmation arrived. */
export function appliedDay(job: JobApplication): string | null {
  return job.appliedAt ?? firstDay(stageEvents(job), (s) => s === 'Applied');
}

export interface ApplicationOutcome {
  replied: boolean;
  interviewed: boolean;
  /** Days from applying to the first reply, when both dates are known. */
  daysToReply: number | null;
}

/** Null when the job has not been applied to. */
export function outcomeOf(job: JobApplication): ApplicationOutcome | null {
  const events = stageEvents(job);
  const applied = appliedDay(job);
  if (job.status === 'To Apply' || (job.status === 'On Hold' && !applied)) return null;
  const reply = firstDay(events, (s) => REPLIES.includes(s));
  const days = applied && reply ? daysBetween(applied, reply) : null;
  return {
    replied: REPLIES.includes(job.status) || reply !== null,
    interviewed: [job.status, ...events.map((e) => e.status)].some((s) => s === 'Interview' || s === 'Offer'),
    daysToReply: days !== null && days >= 0 ? days : null,
  };
}
