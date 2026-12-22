import { ClipboardCheck, ExternalLink, Mail } from 'lucide-react';
import { linkHost } from '@/lib/emailLinks';
import { deadlineInfo } from '@/lib/status';
import type { ActionItem, ActionItemType } from '@/types/job';
import { undoBtn as smallBtn } from './ui';

const LABELS: Record<ActionItemType, { badge: string; open: string }> = {
  assessment: { badge: 'Assessment', open: 'Open Assessment' },
  form: { badge: 'Form', open: 'Open Form' },
  interview_booking: { badge: 'Interview Booking', open: 'Book Interview' },
};

const openBtn =
  'focus-ring inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-ink px-2 text-xs font-medium text-ink-fg transition-colors hover:bg-ink-hover';

/**
 * Buttons for the test, form or booking page an email asks for, and for the email itself.
 * `brief` leaves out the summary and date where the to-do next to it already shows them.
 */
export default function ActionItemLinks({ item, company, brief = false, className = '' }: { item: ActionItem; company: string; brief?: boolean; className?: string }) {
  const { badge, open } = LABELS[item.type];
  const isDate = item.deadline !== null && /^\d{4}-\d{2}-\d{2}$/.test(item.deadline);
  const due = isDate ? (brief ? null : deadlineInfo(item.deadline!)?.label) : item.deadline && `Time limit: ${item.deadline}`;
  return (
    <div className={className} data-testid="action-item">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-line px-1.5 py-0.5 font-medium">
          <ClipboardCheck className="h-3 w-3" aria-hidden /> {badge}
        </span>
        {due && <span className="font-medium text-fg">{due}</span>}
        {!brief && item.summary && <span>{item.summary}</span>}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {item.url && (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className={openBtn} aria-label={`${open}: ${company} (opens in a new tab)`}>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden /> {open}
          </a>
        )}
        {item.gmailUrl && (
          <a href={item.gmailUrl} target="_blank" rel="noopener noreferrer" className={smallBtn} aria-label={`View in Gmail: ${company} (opens in a new tab)`}>
            <Mail className="h-3.5 w-3.5" aria-hidden /> View in Gmail
          </a>
        )}
        {/* The real destination, so a fake link is easier to notice. */}
        {item.url && <span className="min-w-0 break-all text-xs text-subtle">{linkHost(item.url)}</span>}
      </div>
    </div>
  );
}
