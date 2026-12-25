'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlarmClock, ArrowLeft, Check, ExternalLink, FileQuestion, MailPlus, Trash2 } from 'lucide-react';
import { deadlineInfo, formatDate, timeAgo } from '@/lib/status';
import { interviewFor } from '@/lib/interview';
import { undoableChange } from '@/lib/undoStatus';
import DraftDialog from './DraftDialog';
import ActionItemLinks from './ActionItemLinks';
import InterviewDetails from './InterviewDetails';
import ActivityTimeline from './ActivityTimeline';
import { JobForm } from './JobModal';
import { useJobs } from './Providers';
import { AutoTrackBadge, EmptyState, ScoreBadge, Skeleton, StatusBadge, btnDanger, btnSecondary } from './ui';

export function JobDetailSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading application" className="mx-auto max-w-3xl space-y-4">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}

export default function JobDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { jobs, state, updateJob, undoStatus, deleteJob, clearAction } = useJobs();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [drafting, setDrafting] = useState(false);

  if (state === 'loading') return <JobDetailSkeleton />;

  const job = jobs.find((j) => j.id === id);
  if (!job) {
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState icon={<FileQuestion className="h-5 w-5" aria-hidden />} title="Application not found">
          <p>It may have been deleted.</p>
          <Link href="/board" className={`${btnSecondary} mt-4`}>
            Back to board
          </Link>
        </EmptyState>
      </div>
    );
  }

  const interview = interviewFor(job);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/board" className="inline-flex items-center gap-1 rounded text-sm font-medium text-muted hover:text-fg focus-ring">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Back to board
      </Link>

      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium uppercase tracking-wide text-subtle">{job.company}</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{job.role}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-subtle">
            <StatusBadge status={job.status} />
            <ScoreBadge score={job.score} />
            <span>Updated {formatDate(job.updatedAt)}</span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {job.status !== 'To Apply' && (
            <button type="button" className={btnSecondary} onClick={() => setDrafting(true)}>
              <MailPlus className="h-4 w-4" aria-hidden /> Draft email
            </button>
          )}
          {job.url && (
            <a href={job.url} target="_blank" rel="noopener noreferrer" className={btnSecondary}>
              <ExternalLink className="h-4 w-4" aria-hidden /> Open job posting
            </a>
          )}
        </div>
        <DraftDialog job={drafting ? job : null} onClose={() => setDrafting(false)} />
      </header>

      {(job.actionRequired || job.actionItem || job.lastEventSummary) && (
        <section aria-label="Latest update" className="rounded-lg border border-line bg-surface p-4 sm:p-5">
          {job.lastEventSummary && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <AutoTrackBadge />
              <span className="text-fg">{job.lastEventSummary}</span>
              {job.lastAutoUpdatedAt && <span className="text-xs text-subtle">· {timeAgo(job.lastAutoUpdatedAt)}</span>}
            </p>
          )}
          {(job.actionRequired || job.actionItem) && (
            <div className="mt-3 flex flex-col gap-3 rounded-md bg-accent-soft p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2">
                <AlarmClock className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                <div>
                  {job.actionRequired && <p className="text-sm font-medium text-fg">{job.actionRequired}</p>}
                  {job.actionDeadline && <p className="text-xs text-muted">{deadlineInfo(job.actionDeadline)?.label}</p>}
                  {job.actionItem && <ActionItemLinks item={job.actionItem} company={job.company} brief={!!job.actionRequired} className={job.actionRequired ? 'mt-2' : ''} />}
                </div>
              </div>
              <button type="button" className={btnSecondary} onClick={() => void clearAction(job.id)}>
                <Check className="h-4 w-4" aria-hidden /> Mark done
              </button>
            </div>
          )}
        </section>
      )}

      {interview && (
        <section aria-labelledby="interview-h" className="rounded-lg border border-line bg-surface p-4 sm:p-5">
          <h2 id="interview-h" className="font-display text-lg font-semibold">
            Interview
          </h2>
          {!interview.date && interview.status !== 'cancelled' && <p className="mt-1 text-sm text-muted">No date yet. Add it in the form below.</p>}
          <InterviewDetails job={job} event={interview} jobId={job.id} showTime className="mt-2" />
        </section>
      )}

      <section aria-label="Edit application" className="rounded-lg border border-line bg-surface p-4 sm:p-6">
        <JobForm
          key={job.updatedAt}
          initial={job}
          submitLabel="Save changes"
          notesRows={8}
          onSubmit={(input) => updateJob(job.id, input)}
        />
      </section>

      <section aria-labelledby="activity-h" className="rounded-lg border border-line bg-surface p-4 sm:p-6">
        <h2 id="activity-h" className="mb-4 font-display text-lg font-semibold">
          Activity
        </h2>
        <ActivityTimeline entries={job.activityLog ?? []} undoableId={undoableChange(job)?.id} onUndo={() => void undoStatus(job.id)} />
      </section>

      <section aria-labelledby="danger-h" className="rounded-lg border border-line bg-surface p-4 sm:p-6">
        <h2 id="danger-h" className="font-display text-lg font-semibold">
          Delete application
        </h2>
        {!confirming ? (
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">Removes this record permanently.</p>
            <button type="button" className={btnSecondary} onClick={() => setConfirming(true)}>
              <Trash2 className="h-4 w-4" aria-hidden /> Delete…
            </button>
          </div>
        ) : (
          <div role="alertdialog" aria-labelledby="confirm-h" className="mt-2 flex flex-col gap-3 rounded-lg bg-danger-soft p-3 sm:flex-row sm:items-center sm:justify-between">
            <p id="confirm-h" className="text-sm text-danger">
              Delete <strong>{job.role}</strong> at <strong>{job.company}</strong>? This cannot be undone.
            </p>
            <div className="flex gap-2">
              <button type="button" className={btnSecondary} onClick={() => setConfirming(false)} autoFocus>
                Cancel
              </button>
              <button
                type="button"
                className={btnDanger}
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  if (await deleteJob(job.id)) router.push('/board');
                  else setDeleting(false);
                }}
              >
                {deleting ? 'Deleting…' : 'Yes, delete'}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
