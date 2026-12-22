'use client';

import Link from 'next/link';
import { AlarmClock, ArrowRight, Check, Inbox, Sparkles, Undo2 } from 'lucide-react';
import { deadlineInfo, timeAgo } from '@/lib/status';
import { undoableChange } from '@/lib/undoStatus';
import type { JobApplication } from '@/types/job';
import { FollowUpList, UpcomingInterviews } from './FollowUps';
import ActionItemLinks from './ActionItemLinks';
import { useJobs } from './Providers';
import { AutoTrackBadge, StatusBadge, undoBtn } from './ui';

const RECENT_WINDOW_MS = 72 * 60 * 60 * 1000;

const DEADLINE_TONE = {
  overdue: 'text-danger font-medium',
  soon: 'text-fg font-medium',
  later: 'text-muted',
} as const;

function byDeadline(a: JobApplication, b: JobApplication): number {
  // Jobs with a deadline first, earliest first; undated actions after them.
  if (a.actionDeadline && b.actionDeadline) return a.actionDeadline.localeCompare(b.actionDeadline);
  if (a.actionDeadline) return -1;
  if (b.actionDeadline) return 1;
  return (b.lastAutoUpdatedAt ?? b.updatedAt).localeCompare(a.lastAutoUpdatedAt ?? a.updatedAt);
}

/** Dashboard section: what needs doing, and what Auto-Track changed in the last 72 hours. */
export default function DailyDigest({ jobs }: { jobs: JobApplication[] }) {
  const { clearAction, pending, undoStatus } = useJobs();
  const now = new Date();

  const actions = jobs.filter((j) => (j.actionRequired || j.actionItem) && j.status !== 'Rejected').sort(byDeadline);
  const recent = jobs
    .filter((j) => j.lastAutoUpdatedAt && now.getTime() - new Date(j.lastAutoUpdatedAt).getTime() <= RECENT_WINDOW_MS)
    .sort((a, b) => b.lastAutoUpdatedAt!.localeCompare(a.lastAutoUpdatedAt!));

  return (
    <section aria-labelledby="digest-h" className="rounded-lg border border-line bg-surface" data-testid="daily-digest">
      <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h2 id="digest-h" className="font-display text-lg font-semibold">
            Daily Digest &amp; Action Required
          </h2>
          <p className="text-xs text-subtle">Interviews and follow-ups, to-dos from your emails, and what Auto-Track changed in the last 72 hours.</p>
        </div>
        <Link href="/sync" className="inline-flex items-center gap-1 self-start rounded text-sm font-medium text-accent hover:underline focus-ring sm:self-auto">
          Sync Center <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      {pending.length > 0 && (
        <Link
          href="/sync#pending"
          className="focus-ring mx-4 mb-4 flex items-center gap-2 rounded-md bg-accent-soft px-3 py-2 text-sm text-accent hover:underline sm:mx-5"
        >
          <Inbox className="h-4 w-4 shrink-0" aria-hidden />
          {pending.length} email{pending.length === 1 ? '' : 's'} waiting for review in the Sync Center
        </Link>
      )}

      <UpcomingInterviews jobs={jobs} />
      <FollowUpList jobs={jobs} />

      <div className="grid gap-px border-t border-line bg-line lg:grid-cols-2">
        <div className="bg-surface p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-subtle">
            <AlarmClock className="h-4 w-4" aria-hidden /> Action required
            <span className="font-mono tabular-nums">({actions.length})</span>
          </h3>
          {actions.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Nothing to do right now.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line" aria-label="Action required">
              {actions.map((j) => {
                const due = j.actionDeadline ? deadlineInfo(j.actionDeadline, now) : null;
                return (
                  <li key={j.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/jobs/${j.id}`} className="rounded text-sm font-medium text-fg hover:text-accent focus-ring">
                        {j.company} · {j.role}
                      </Link>
                      {j.actionRequired && <p className="mt-0.5 text-sm text-muted">{j.actionRequired}</p>}
                      {due && <p className={`mt-0.5 text-xs ${DEADLINE_TONE[due.tone]}`}>{due.label}</p>}
                      {j.actionItem && <ActionItemLinks item={j.actionItem} company={j.company} brief={!!j.actionRequired} className="mt-2" />}
                    </div>
                    <button
                      type="button"
                      onClick={() => void clearAction(j.id)}
                      className="focus-ring inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-line px-2 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                      aria-label={`Mark done: ${j.actionRequired ?? j.actionItem?.summary ?? 'email request'} (${j.company})`}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden /> Done
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="bg-surface p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-subtle">
            <Sparkles className="h-4 w-4" aria-hidden /> Auto-updated
            <span className="font-mono tabular-nums">({recent.length})</span>
          </h3>
          {recent.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              No email updates in the last 72 hours.{' '}
              <Link href="/sync" className="rounded font-medium text-accent hover:underline focus-ring">
                Run a sync
              </Link>
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line" aria-label="Auto-updated applications">
              {recent.map((j) => {
                const change = undoableChange(j);
                return (
                <li key={j.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/jobs/${j.id}`} className="rounded text-sm font-medium text-fg hover:text-accent focus-ring">
                      {j.company} · {j.role}
                    </Link>
                    <StatusBadge status={j.status} />
                    {change?.source === 'email_ai' && (
                      <button
                        type="button"
                        className={undoBtn}
                        onClick={() => void undoStatus(j.id)}
                        aria-label={`Undo: move ${j.company} back to ${change.fromStatus}`}
                      >
                        <Undo2 className="h-3.5 w-3.5" aria-hidden /> Undo
                      </button>
                    )}
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <AutoTrackBadge />
                    <span>{j.lastEventSummary}</span>
                    <span className="text-subtle">· {timeAgo(j.lastAutoUpdatedAt!, now.getTime())}</span>
                  </p>
                </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
