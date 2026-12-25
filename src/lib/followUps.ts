import type { JobApplication } from '@/types/job';
import { appliedDay } from './applicationHistory';
import { dayOf, daysBetween } from './dates';

/* Which jobs need a nudge. Days count from the last follow-up when there was one. */

export const FOLLOW_UP_DAYS = 7;
export const OVERDUE_DAYS = 14;
export const AFTER_INTERVIEW_DAYS = 5;

export interface FollowUp {
  job: JobApplication;
  kind: 'application' | 'afterInterview';
  /** Days since applying, the interview or the last follow-up. */
  days: number;
  overdue: boolean;
  since: 'applied' | 'interview' | 'followedUp';
}

export function followUpFor(job: JobApplication, now: Date = new Date()): FollowUp | null {
  const today = dayOf(now)!;
  const start = job.status === 'Applied' ? appliedDay(job) : job.status === 'Interview' ? (job.interviewAt?.slice(0, 10) ?? null) : null;
  if (!start) return null;
  const nudged = job.followedUpAt && job.followedUpAt >= start ? job.followedUpAt : null;
  const days = daysBetween(nudged ?? start, today);
  if (job.status === 'Applied') {
    if (days < FOLLOW_UP_DAYS) return null;
    return { job, kind: 'application', days, overdue: days >= OVERDUE_DAYS, since: nudged ? 'followedUp' : 'applied' };
  }
  if (days < AFTER_INTERVIEW_DAYS) return null;
  return { job, kind: 'afterInterview', days, overdue: false, since: nudged ? 'followedUp' : 'interview' };
}

/** After interviews first, then the longest wait; ties go to the better match. */
export function followUps(jobs: JobApplication[], now: Date = new Date()): FollowUp[] {
  return jobs
    .flatMap((j) => followUpFor(j, now) ?? [])
    .sort((a, b) => Number(b.kind === 'afterInterview') - Number(a.kind === 'afterInterview') || b.days - a.days || (b.job.score ?? 0) - (a.job.score ?? 0));
}

export interface UpcomingInterview {
  job: JobApplication;
  /** Null when no date is known yet. */
  when: string | null;
  days: number | null;
}

/** Interviews today or later, soonest first, then those still without a date. */
export function upcomingInterviews(jobs: JobApplication[], now: Date = new Date()): UpcomingInterview[] {
  const today = dayOf(now)!;
  return jobs
    .filter((j) => j.status === 'Interview' && (!j.interviewAt || j.interviewAt.slice(0, 10) >= today))
    // A cancelled interview is listed only while its Calendar event still has to be removed.
    .filter((j) => j.interviewAt || j.interviewEvent?.status !== 'cancelled' || j.interviewEvent.calendarEventId)
    .map((job) => ({ job, when: job.interviewAt ?? null, days: job.interviewAt ? daysBetween(today, job.interviewAt) : null }))
    .sort((a, b) => (a.when ?? '9').localeCompare(b.when ?? '9'));
}

export function inDays(days: number): string {
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

export function followUpLabel({ days, since }: Pick<FollowUp, 'days' | 'since'>): string {
  const n = `${days} day${days === 1 ? '' : 's'}`;
  if (since === 'interview') return `No feedback ${n} after the interview`;
  return since === 'followedUp' ? `No reply ${n} after your follow-up` : `No reply ${n} after applying`;
}
