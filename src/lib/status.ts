import type { JobStatus } from '@/types/job';

/**
 * Status is the one place the UI uses hue: each stage gets a fixed colour (identity, not rank),
 * always paired with its text label so colour is never the only signal.
 * Badge text uses the 700 step in light and 300 step in dark (both ≥ 4.5:1 on their tint).
 */
export const STATUS_STYLES: Record<JobStatus, { badge: string; dot: string }> = {
  'To Apply': {
    badge: 'bg-stone-100 text-stone-700 ring-stone-300 dark:bg-stone-500/15 dark:text-stone-300 dark:ring-stone-500/30',
    dot: 'bg-stone-400',
  },
  Applied: {
    badge: 'bg-sky-50 text-sky-800 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30',
    dot: 'bg-sky-500',
  },
  Assessment: {
    badge: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-500/30',
    dot: 'bg-violet-500',
  },
  Interview: {
    badge: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
    dot: 'bg-amber-500',
  },
  Offer: {
    badge: 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30',
    dot: 'bg-emerald-500',
  },
  'On Hold': {
    badge: 'bg-cyan-50 text-cyan-800 ring-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-300 dark:ring-cyan-500/30',
    dot: 'bg-cyan-500',
  },
  Rejected: {
    badge: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30',
    dot: 'bg-rose-500',
  },
};

/** Statuses that count as an active pipeline (applied and still in play). */
export const ACTIVE_STATUSES: readonly JobStatus[] = ['Applied', 'Assessment', 'Interview', 'Offer'];

/** Highest score first; unscored jobs go last. */
export function compareScore(a: { score: number | null }, b: { score: number | null }): number {
  return (b.score ?? -1) - (a.score ?? -1);
}

/** Score badges stay monochrome: emphasis by weight and fill, not by hue. */
export function scoreTone(score: number | null): string {
  if (score === null) return 'text-muted border border-dashed border-line';
  if (score >= 4.5) return 'bg-ink text-ink-fg';
  if (score >= 3.5) return 'bg-surface-2 text-fg ring-1 ring-inset ring-line';
  return 'text-muted ring-1 ring-inset ring-line';
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

const DAY_MS = 24 * 60 * 60 * 1000;

function localDayNumber(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

export interface DeadlineInfo {
  label: string;
  tone: 'overdue' | 'soon' | 'later';
  days: number;
}

/** "Due today", "Due in 3 days", "Overdue by 2 days" for a YYYY-MM-DD deadline. */
export function deadlineInfo(isoDate: string, now: Date = new Date()): DeadlineInfo | null {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const days = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS - localDayNumber(now);
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (days < 0) return { label: `Overdue by ${-days} day${days === -1 ? '' : 's'} (${date})`, tone: 'overdue', days };
  if (days === 0) return { label: `Due today (${date})`, tone: 'soon', days };
  if (days === 1) return { label: `Due tomorrow (${date})`, tone: 'soon', days };
  return { label: `Due in ${days} days (${date})`, tone: days <= 3 ? 'soon' : 'later', days };
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const mins = Math.round((now - t) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} day${days === 1 ? '' : 's'} ago` : formatDate(iso);
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
