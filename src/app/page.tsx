'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import CsvToolbar from '@/components/CsvToolbar';
import ReplyRates from '@/components/ReplyRates';
import DailyDigest from '@/components/DailyDigest';
import JobModal from '@/components/JobModal';
import LoadError from '@/components/LoadError';
import NoJobs from '@/components/NoJobs';
import StatCards from '@/components/StatCards';
import StatusChart from '@/components/StatusChart';
import { useJobs } from '@/components/Providers';
import { ScoreBadge, Skeleton, StatusBadge, btnPrimary } from '@/components/ui';
import { compareScore } from '@/lib/status';

export default function DashboardPage() {
  const { jobs, state } = useJobs();
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);

  const top = [...jobs]
    .filter((j) => j.status !== 'Rejected')
    .sort((a, b) => compareScore(a, b) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted">Your job search at a glance.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CsvToolbar />
          <button type="button" className={btnPrimary} onClick={() => setModalOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Add job
          </button>
        </div>
      </div>

      <LoadError />

      {state === 'loading' ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-5">
            <Skeleton className="h-80 lg:col-span-2" />
            <Skeleton className="h-80 lg:col-span-3" />
          </div>
        </div>
      ) : jobs.length === 0 ? (
        <NoJobs onAdd={() => setModalOpen(true)} />
      ) : (
        <>
          <StatCards jobs={jobs} />
          <DailyDigest jobs={jobs} />
          <div className="grid gap-6 lg:grid-cols-5">
            <section aria-labelledby="chart-h" className="rounded-lg border border-line bg-surface p-4 sm:p-5 lg:col-span-2">
              <h2 id="chart-h" className="font-display text-lg font-semibold">
                Applications by status
              </h2>
              <p className="mb-3 text-xs text-subtle">Click a bar to open that column on the board.</p>
              <StatusChart jobs={jobs} />
            </section>

            <section aria-labelledby="top-h" className="rounded-lg border border-line bg-surface lg:col-span-3">
              <div className="flex items-center justify-between p-4 sm:p-5">
                <div>
                  <h2 id="top-h" className="font-display text-lg font-semibold">
                    Top Priority Roles
                  </h2>
                  <p className="text-xs text-subtle">Highest match score first (rejected roles hidden).</p>
                </div>
                <Link href="/board" className="inline-flex items-center gap-1 rounded text-sm font-medium text-accent hover:underline focus-ring">
                  Board <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="top-roles">
                  <thead className="border-y border-line bg-surface-2 text-xs uppercase tracking-wide text-subtle">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium sm:px-5">Role</th>
                      <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">Location</th>
                      <th scope="col" className="px-4 py-2 font-medium">Status</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {top.map((j) => (
                      <tr key={j.id} onClick={() => router.push(`/jobs/${j.id}`)} className="cursor-pointer hover:bg-surface-2">
                        <td className="px-4 py-3 sm:px-5">
                          <Link href={`/jobs/${j.id}`} className="rounded font-medium text-fg hover:text-accent focus-ring" onClick={(e) => e.stopPropagation()}>
                            {j.role}
                          </Link>
                          <p className="text-xs text-subtle">{j.company}</p>
                        </td>
                        <td className="hidden px-4 py-3 text-muted md:table-cell">{j.location}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={j.status} />
                        </td>
                        <td className="px-4 py-3 text-right sm:px-5">
                          <ScoreBadge score={j.score} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
          <ReplyRates jobs={jobs} />
        </>
      )}

      <JobModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </div>
  );
}
