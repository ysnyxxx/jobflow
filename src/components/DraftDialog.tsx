'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { dayOf } from '@/lib/dates';
import { DRAFT_LABELS, draftEmail, suggestedDraft, type DraftKind } from '@/lib/emailDrafts';
import type { JobApplication } from '@/types/job';
import { useJobs } from './Providers';
import { useToast } from './Toast';
import { btnGhost, btnPrimary, btnSecondary, inputCls } from './ui';

function DraftForm({ job, onClose }: { job: JobApplication; onClose: () => void }) {
  const { user, markFollowedUp } = useJobs();
  const { notify } = useToast();
  const uid = useId();
  const [kind, setKind] = useState<DraftKind>(() => suggestedDraft(job, dayOf(new Date())!));
  const [draft, setDraft] = useState(() => draftEmail(job, kind, user?.name));

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${what} copied.`);
    } catch {
      notify('Could not copy. Select the text and copy it yourself.', 'error');
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <div>
        <label htmlFor={`${uid}-kind`} className="mb-1.5 block text-sm font-medium">
          Type
        </label>
        <select
          id={`${uid}-kind`}
          className={inputCls}
          value={kind}
          onChange={(e) => {
            const next = e.target.value as DraftKind;
            setKind(next);
            setDraft(draftEmail(job, next, user?.name));
          }}
        >
          {Object.entries(DRAFT_LABELS).map(([k, text]) => (
            <option key={k} value={k}>
              {text}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${uid}-subject`} className="mb-1.5 block text-sm font-medium">
          Subject
        </label>
        <div className="flex gap-2">
          <input id={`${uid}-subject`} className={inputCls} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
          <button type="button" className={btnSecondary} onClick={() => void copy(draft.subject, 'Subject')} aria-label="Copy subject">
            <Copy className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
      <div>
        <label htmlFor={`${uid}-body`} className="mb-1.5 block text-sm font-medium">
          Message
        </label>
        <textarea id={`${uid}-body`} rows={12} className={inputCls} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        {kind !== 'confirmInterview' && (
          <button
            type="button"
            className={btnGhost}
            onClick={async () => {
              if (await markFollowedUp(job.id)) onClose();
            }}
          >
            <Check className="h-4 w-4" aria-hidden /> I sent it
          </button>
        )}
        <button type="button" className={btnPrimary} onClick={() => void copy(draft.body, 'Message')}>
          <Copy className="h-4 w-4" aria-hidden /> Copy message
        </button>
      </div>
    </div>
  );
}

/** An editable email draft to copy. Open while `job` is set. */
export default function DraftDialog({ job, onClose }: { job: JobApplication | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const open = job !== null;

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50"
    >
      {job && (
        <div className="p-4 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={titleId} className="font-display text-xl font-semibold tracking-tight">
                Draft email
              </h2>
              <p className="text-sm text-muted">
                {job.company} · {job.role}. JobFlow does not send it: copy it into your own email.
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close dialog" className="focus-ring rounded-lg p-1.5 text-subtle hover:bg-surface-2 hover:text-fg">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <DraftForm job={job} onClose={onClose} />
        </div>
      )}
    </dialog>
  );
}
