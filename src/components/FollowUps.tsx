'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CalendarClock, Check, Clock, MailPlus } from 'lucide-react';
import { formatWhen } from '@/lib/dates';
import { followUpLabel, followUps, inDays, upcomingInterviews } from '@/lib/followUps';
import type { JobApplication } from '@/types/job';
import { interviewFor } from '@/lib/interview';
import DraftDialog from './DraftDialog';
import InterviewDetails, { interviewTime } from './InterviewDetails';
import { useJobs } from './Providers';
import { btnGhost, undoBtn as smallBtn } from './ui';

const SHOWN = 5;

function JobLink({ job }: { job: JobApplication }) {
  return (
    <Link href={`/jobs/${job.id}`} className="focus-ring rounded text-sm font-medium text-fg hover:text-accent">
      {job.company} · {job.role}
    </Link>
  );
}

/** Pinned first: interviews from today on, and any that still need a date. */
export function UpcomingInterviews({ jobs }: { jobs: JobApplication[] }) {
  const [drafting, setDrafting] = useState<JobApplication | null>(null);
  const items = upcomingInterviews(jobs);
  if (!items.length) return null;
  return (
    <div className="border-t border-line p-4 sm:p-5" data-testid="upcoming-interviews">
      <h3 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-subtle">
        <CalendarClock className="h-4 w-4" aria-hidden /> Upcoming interviews
        <span className="font-mono tabular-nums">({items.length})</span>
      </h3>
      <ul className="mt-3 divide-y divide-line" aria-label="Upcoming interviews">
        {items.map(({ job, when, days }) => {
          const event = interviewFor(job);
          return (
            <li key={job.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <JobLink job={job} />
                {when ? (
                  <p className="mt-0.5 text-sm">
                    <span className="font-medium text-accent">{inDays(days!)}</span> <span className="text-muted">· {(event && interviewTime(event)) ?? formatWhen(when)}</span>
                  </p>
                ) : (
                  event?.status !== 'cancelled' && <p className="mt-0.5 text-sm text-muted">No date yet. Open the job to add it.</p>
                )}
                {event && <InterviewDetails job={job} event={event} jobId={job.id} className="mt-1.5" />}
              </div>
              <button type="button" className={`${smallBtn} self-start`} onClick={() => setDrafting(job)} aria-label={`Draft email to ${job.company}`}>
                <MailPlus className="h-3.5 w-3.5" aria-hidden /> Draft email
              </button>
            </li>
          );
        })}
      </ul>
      <DraftDialog job={drafting} onClose={() => setDrafting(null)} />
    </div>
  );
}

/** Applications without a reply for 7 days (overdue at 14), and interviews without feedback for 5. */
export function FollowUpList({ jobs }: { jobs: JobApplication[] }) {
  const { markFollowedUp } = useJobs();
  const [drafting, setDrafting] = useState<JobApplication | null>(null);
  const [all, setAll] = useState(false);
  const items = followUps(jobs);
  if (!items.length) return null;
  const overdue = items.filter((i) => i.overdue).length;
  return (
    <div className="border-t border-line p-4 sm:p-5" data-testid="follow-ups">
      <h3 className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-subtle">
        <Clock className="h-4 w-4" aria-hidden /> Follow up
        <span className="font-mono tabular-nums">({items.length})</span>
        {overdue > 0 && <span className="normal-case tracking-normal text-danger">{overdue} overdue</span>}
      </h3>
      <ul className="mt-3 divide-y divide-line" aria-label="Follow up">
        {(all ? items : items.slice(0, SHOWN)).map((f) => (
          <li key={f.job.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <JobLink job={f.job} />
              <p className={`mt-0.5 text-xs ${f.overdue ? 'font-medium text-danger' : 'text-muted'}`}>
                {f.overdue && 'Overdue: '}
                {followUpLabel(f)}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button type="button" className={smallBtn} onClick={() => setDrafting(f.job)} aria-label={`Draft email to ${f.job.company}`}>
                <MailPlus className="h-3.5 w-3.5" aria-hidden /> Draft email
              </button>
              <button type="button" className={smallBtn} onClick={() => void markFollowedUp(f.job.id)} aria-label={`Mark followed up: ${f.job.company}`}>
                <Check className="h-3.5 w-3.5" aria-hidden /> Followed up
              </button>
            </div>
          </li>
        ))}
      </ul>
      {items.length > SHOWN && (
        <button type="button" className={`${btnGhost} mt-2 -ml-3`} onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
      <DraftDialog job={drafting} onClose={() => setDrafting(null)} />
    </div>
  );
}
