import { ACTIVE_STATUSES } from '@/lib/status';
import type { JobApplication } from '@/types/job';

export function computeStats(jobs: JobApplication[]) {
  const total = jobs.length;
  const active = jobs.filter((j) => ACTIVE_STATUSES.includes(j.status)).length;
  const stages = jobs.filter((j) => j.status === 'Assessment' || j.status === 'Interview').length;
  const avg = total ? jobs.reduce((sum, j) => sum + j.score, 0) / total : 0;
  return { total, active, stages, avg };
}

/** KPI strip: four cells in one bordered panel, number-first (hero-number pattern). */
export default function StatCards({ jobs }: { jobs: JobApplication[] }) {
  const { total, active, stages, avg } = computeStats(jobs);
  const cards = [
    { label: 'Total Tracked', value: String(total), hint: 'All applications' },
    { label: 'Applied / Active', value: String(active), hint: 'Applied through Offer' },
    { label: 'Assessments & Interviews', value: String(stages), hint: 'In progress now' },
    { label: 'Average Match Score', value: total ? avg.toFixed(1) : '—', hint: 'Out of 5.0' },
  ];

  return (
    <section aria-label="Key metrics" className="grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-line gap-px lg:grid-cols-4">
      {cards.map(({ label, value, hint }) => (
        <div key={label} data-testid="kpi-card" className="bg-surface p-4 sm:p-6">
          <p className="text-sm text-muted">{label}</p>
          <p className="mt-2 font-display text-4xl font-semibold tabular-nums tracking-tight">{value}</p>
          <p className="mt-1 text-xs text-subtle">{hint}</p>
        </div>
      ))}
    </section>
  );
}
