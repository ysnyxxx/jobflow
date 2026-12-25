'use client';

import Link from 'next/link';
import { CalendarClock, Clock, Hash, MapPin, Pencil } from 'lucide-react';
import { JOB_STATUSES, type JobApplication, type JobStatus } from '@/types/job';
import { formatWhen } from '@/lib/dates';
import { followUpFor, followUpLabel, upcomingInterviews } from '@/lib/followUps';
import { interviewFor } from '@/lib/interview';
import { formatDate } from '@/lib/status';
import { ScoreBadge } from './ui';
import ActionItemLinks from './ActionItemLinks';
import InterviewDetails, { interviewTime } from './InterviewDetails';
import { useJobs } from './Providers';

export default function JobCard({ job, onEdit }: { job: JobApplication; onEdit: (job: JobApplication) => void }) {
  const { setStatus } = useJobs();
  const followUp = followUpFor(job);
  const upcoming = upcomingInterviews([job])[0];
  const interview = upcoming ? interviewFor(job) : null;

  return (
    <article
      data-testid="job-card"
      aria-label={`${job.role} at ${job.company}`}
      className="group relative rounded-lg border border-line bg-surface p-4 transition-colors hover:border-line-strong"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-muted">{job.company}</p>
          <Link
            href={`/jobs/${job.id}`}
            className="mt-0.5 block rounded font-semibold leading-snug text-fg hover:text-accent focus-ring"
          >
            {job.role}
          </Link>
        </div>
        <ScoreBadge score={job.score} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
        <span className="inline-flex items-center gap-1">
          <MapPin className="h-3.5 w-3.5" aria-hidden />
          {job.location}
        </span>
        {job.reqId && (
          <span className="inline-flex items-center gap-1 font-mono">
            <Hash className="h-3.5 w-3.5" aria-hidden />
            {job.reqId}
          </span>
        )}
      </div>

      {upcoming?.when && (
        <p className="mt-2 flex items-center gap-1 text-xs font-medium text-accent">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden /> Interview {(interview && interviewTime(interview)) ?? formatWhen(upcoming.when)}
        </p>
      )}
      {interview && <InterviewDetails job={job} event={interview} jobId={job.id} className="mt-2" />}
      {followUp && (
        <p className={`mt-2 flex items-center gap-1 text-xs font-medium ${followUp.overdue ? 'text-danger' : 'text-muted'}`} data-testid="follow-up-flag">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden /> {followUpLabel(followUp)}
        </p>
      )}

      {job.actionItem && job.status !== 'Rejected' && <ActionItemLinks item={job.actionItem} company={job.company} className="mt-3" />}

      <div className="mt-3 flex items-center gap-2">
        <label className="sr-only" htmlFor={`status-${job.id}`}>
          Status for {job.role} at {job.company}
        </label>
        <select
          id={`status-${job.id}`}
          data-testid="status-select"
          value={job.status}
          onChange={(e) => void setStatus(job.id, e.target.value as JobStatus)}
          className="min-w-0 flex-1 h-8 rounded-md border border-line-strong bg-surface px-2 text-xs font-medium text-fg focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
        >
          {JOB_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => onEdit(job)}
          aria-label={`Edit ${job.role} at ${job.company}`}
          className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line text-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <p className="mt-2 text-xs text-subtle">Updated {formatDate(job.updatedAt)}</p>
    </article>
  );
}
