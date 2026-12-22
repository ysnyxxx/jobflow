import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { STATUS_STYLES, scoreTone } from '@/lib/status';
import type { JobStatus } from '@/types/job';

/*
 * Shared primitives. Radius scale: rounded (4px) for badges, rounded-md (6px) for controls,
 * rounded-lg (8px) for cards and panels. Spacing stays on the 4px grid.
 */

export function StatusBadge({ status }: { status: JobStatus }) {
  const s = STATUS_STYLES[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden />
      {status}
    </span>
  );
}

export function ScoreBadge({ score }: { score: number | null }) {
  return (
    <span
      className={`inline-flex min-w-9 items-center justify-center rounded px-1.5 py-0.5 font-mono text-xs font-medium tabular-nums ${scoreTone(score)}`}
      aria-label={score === null ? 'Not scored yet' : `Match score ${score.toFixed(1)} out of 5`}
      title={score === null ? 'Not scored yet' : 'Match score (1–5)'}
    >
      {score === null ? '—' : score.toFixed(1)}
    </span>
  );
}

/** Marks something Auto-Track changed. Accent on accent-soft: 5.1:1 light, 6.4:1 dark. */
export function AutoTrackBadge({ label = 'Auto-Track' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium text-accent bg-accent-soft">
      <Sparkles className="h-3 w-3" aria-hidden />
      {label}
    </span>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-surface-2 ${className}`} aria-hidden />;
}

export function Panel({ className = '', children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={`rounded-lg border border-line bg-surface ${className}`} {...rest}>
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-md bg-surface-2 text-muted">{icon}</div>
      <h2 className="mt-4 font-display text-lg font-semibold">{title}</h2>
      <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>
    </div>
  );
}

const btnBase =
  'focus-ring inline-flex h-9 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';
export const btnPrimary = `${btnBase} bg-ink text-ink-fg hover:bg-ink-hover`;
export const btnSecondary = `${btnBase} border border-line bg-surface text-fg hover:bg-surface-2`;
export const btnGhost = `${btnBase} text-muted hover:bg-surface-2 hover:text-fg`;
export const btnDanger = `${btnBase} bg-danger text-white hover:opacity-90 dark:text-ink-fg`;
/** Small inline action in lists. */
export const undoBtn =
  'focus-ring inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line px-2 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg';
export const inputCls =
  'w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-fg placeholder:text-subtle transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger/20';
export const iconBtn =
  'focus-ring inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-fg';
