import { ArrowRight, FileSpreadsheet, Mail, PenLine, Sheet, Undo2 } from 'lucide-react';
import { formatDateTime } from '@/lib/status';
import type { ActivityLogEntry, ActivitySource } from '@/types/job';
import { AutoTrackBadge, StatusBadge, undoBtn } from './ui';

const SOURCE: Record<ActivitySource, { icon: typeof Mail; label: string }> = {
  email_ai: { icon: Mail, label: 'Email' },
  manual: { icon: PenLine, label: 'You' },
  csv: { icon: FileSpreadsheet, label: 'CSV import' },
  sheet: { icon: Sheet, label: 'Google Sheets' },
};

/** Newest-first history of a job: Auto-Track emails, manual status changes and imports. */
export default function ActivityTimeline({
  entries,
  undoableId,
  onUndo,
}: {
  entries: ActivityLogEntry[];
  /** The status change that can still be undone. */
  undoableId?: string;
  onUndo?: () => void;
}) {
  if (!entries.length) {
    return <p className="text-sm text-muted">No activity yet. Status changes and Auto-Track email updates will appear here.</p>;
  }
  const sorted = [...entries].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return (
    <ol className="relative space-y-5 border-l border-line pl-5" aria-label="Activity log" data-testid="activity-log">
      {sorted.map((e) => {
        const { icon: Icon, label } = SOURCE[e.source];
        return (
          <li key={e.id} className="relative">
            <span className="absolute -left-[31px] top-0 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface text-muted" aria-hidden>
              <Icon className="h-3 w-3" />
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-fg">{e.summary}</p>
              {e.source === 'email_ai' && <AutoTrackBadge />}
            </div>
            {e.fromStatus && e.toStatus && (
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <span className="sr-only">Status changed from</span>
                <StatusBadge status={e.fromStatus} />
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                <span className="sr-only">to</span>
                <StatusBadge status={e.toStatus} />
                {onUndo && e.id === undoableId && (
                  <button type="button" className={`${undoBtn} ml-1`} onClick={onUndo} aria-label={`Undo: move back to ${e.fromStatus}`}>
                    <Undo2 className="h-3.5 w-3.5" aria-hidden /> Undo
                  </button>
                )}
              </p>
            )}
            {e.emailSubject && (
              <p className="mt-1 text-xs text-muted">
                <span className="text-subtle">Subject:</span> “{e.emailSubject}”
              </p>
            )}
            <p className="mt-1 text-xs text-subtle">
              {label} · <time dateTime={e.timestamp}>{formatDateTime(e.timestamp)}</time>
            </p>
          </li>
        );
      })}
    </ol>
  );
}
