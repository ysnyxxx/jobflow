'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, Clock, Plus, Search, SearchX, X } from 'lucide-react';
import { JOB_STATUSES, isJobStatus, type JobApplication, type JobStatus } from '@/types/job';
import { STATUS_STYLES, compareScore } from '@/lib/status';
import CsvToolbar from './CsvToolbar';
import JobCard from './JobCard';
import JobModal from './JobModal';
import LoadError from './LoadError';
import NoJobs from './NoJobs';
import { useJobs } from './Providers';
import { EmptyState, Skeleton, btnPrimary, inputCls } from './ui';

type SortKey = 'score' | 'recent';

export function BoardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading board" className="space-y-4">
      <Skeleton className="h-9 w-40" />
      <Skeleton className="h-10 w-full" />
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-96 w-72 shrink-0" />
        ))}
      </div>
    </div>
  );
}

export default function BoardView() {
  const { jobs, state } = useJobs();
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('score');
  const [modal, setModal] = useState<{ open: boolean; job: JobApplication | null }>({ open: false, job: null });

  // Status filter lives in the URL (?status=Interview&status=Offer) so the dashboard chart can link here.
  const selected = useMemo(() => new Set(params.getAll('status').filter(isJobStatus)), [params]);
  const toggleStatus = (s: JobStatus) => {
    const next = new Set(selected);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    const qs = new URLSearchParams();
    for (const st of JOB_STATUSES) if (next.has(st)) qs.append('status', st);
    router.replace(qs.size ? `/board?${qs}` : '/board', { scroll: false });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = jobs.filter(
      (j) => !q || j.company.toLowerCase().includes(q) || j.role.toLowerCase().includes(q) || (j.reqId ?? '').toLowerCase().includes(q),
    );
    return list.sort((a, b) => (sort === 'score' ? compareScore(a, b) || b.updatedAt.localeCompare(a.updatedAt) : b.updatedAt.localeCompare(a.updatedAt)));
  }, [jobs, query, sort]);

  const columns = JOB_STATUSES.filter((s) => selected.size === 0 || selected.has(s));
  const visibleCount = filtered.filter((j) => columns.includes(j.status)).length;

  if (state === 'loading') return <BoardSkeleton />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Board</h1>
          <p className="text-sm text-muted">
            {visibleCount} of {jobs.length} application{jobs.length === 1 ? '' : 's'} shown
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CsvToolbar />
          <button type="button" className={btnPrimary} onClick={() => setModal({ open: true, job: null })}>
            <Plus className="h-4 w-4" aria-hidden /> Add job
          </button>
        </div>
      </div>

      <LoadError />

      {jobs.length === 0 ? (
        <NoJobs onAdd={() => setModal({ open: true, job: null })} />
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
                <input
                  type="search"
                  aria-label="Search by company, role or Req ID"
                  placeholder="Search company, role or Req ID…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className={`${inputCls} pl-9`}
                />
              </div>
              <div role="group" aria-label="Sort cards" className="inline-flex rounded-md border border-line bg-surface-2 p-0.5">
                {(
                  [
                    { key: 'score', label: 'Score High–Low', icon: ArrowDownWideNarrow },
                    { key: 'recent', label: 'Recently Updated', icon: Clock },
                  ] as const
                ).map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={sort === key}
                    onClick={() => setSort(key)}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium transition-colors focus-ring ${
                      sort === key ? 'bg-surface text-fg shadow-sm ring-1 ring-line' : 'text-muted hover:text-fg'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div role="group" aria-label="Filter by status" className="flex flex-wrap items-center gap-1.5">
              {JOB_STATUSES.map((s) => {
                const on = selected.has(s);
                const count = jobs.filter((j) => j.status === s).length;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleStatus(s)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-ring ${
                      on ? 'border-ink bg-ink text-ink-fg' : 'border-line bg-surface text-fg hover:bg-surface-2'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-ink-fg' : STATUS_STYLES[s].dot}`} aria-hidden />
                    {s}
                    <span className={on ? 'text-ink-fg/70' : 'text-subtle'}>{count}</span>
                  </button>
                );
              })}
              {selected.size > 0 && (
                <button type="button" onClick={() => router.replace('/board', { scroll: false })} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted hover:text-fg focus-ring">
                  <X className="h-3.5 w-3.5" aria-hidden /> Clear
                </button>
              )}
            </div>
          </div>

          {visibleCount === 0 && (
            <EmptyState icon={<SearchX className="h-5 w-5" aria-hidden />} title="No matching applications">
              Try a different search term or clear the status filters.
            </EmptyState>
          )}

          <div className="relative -mx-4 flex snap-x snap-proximity gap-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6" data-testid="board">
            {columns.map((status) => {
              const items = filtered.filter((j) => j.status === status);
              return (
                <section
                  key={status}
                  aria-labelledby={`col-${status}`}
                  data-testid={`column-${status}`}
                  className="flex w-[85vw] max-w-xs shrink-0 snap-start flex-col rounded-lg bg-surface-2 p-2 sm:w-72"
                >
                  <h2 id={`col-${status}`} className="flex items-center gap-2 px-1.5 pb-2 pt-1 text-sm font-semibold text-fg">
                    <span className={`h-2 w-2 rounded-full ${STATUS_STYLES[status].dot}`} aria-hidden />
                    {status}
                    <span className="ml-auto rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-muted">{items.length}</span>
                  </h2>
                  <div className="flex flex-col gap-2">
                    {items.map((job) => (
                      <JobCard key={job.id} job={job} onEdit={(j) => setModal({ open: true, job: j })} />
                    ))}
                    {items.length === 0 && <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-subtle">Nothing here</p>}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      <JobModal open={modal.open} job={modal.job} onClose={() => setModal({ open: false, job: null })} />
    </div>
  );
}
