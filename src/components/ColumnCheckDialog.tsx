'use client';

import { useEffect, useId, useRef } from 'react';
import { describeIssues } from '@/lib/sheetColumns';
import { btnPrimary, btnSecondary } from './ui';

/** What is wrong with the Sheet's columns, in words. */
export function ColumnIssueList({ issues }: { issues: readonly string[] }) {
  const { missing, unknown } = describeIssues(issues);
  return (
    <ul className="list-disc space-y-1 pl-5">
      {missing.map((m) => (
        <li key={m.name}>
          <strong className="font-medium">No {m.name} column:</strong> {m.effect}.
        </li>
      ))}
      {unknown.length > 0 && (
        <li className="break-words">
          <strong className="font-medium">Not recognised, so not imported:</strong> {unknown.join(', ')}.
        </li>
      )}
    </ul>
  );
}

/** Asks before syncing a Sheet whose columns do not match. Native <dialog>: focus trapped, Escape cancels. */
export default function ColumnCheckDialog({ issues, onCancel, onConfirm }: { issues: string[] | null; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = issues !== null;

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onCancel={onCancel}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50"
    >
      {issues && (
        <div className="p-4 sm:p-6">
          <h2 id={`${id}-title`} className="font-display text-xl font-semibold tracking-tight">
            Check the Sheet columns
          </h2>
          <div id={`${id}-body`} className="mt-3 space-y-3 text-sm text-fg">
            <p className="text-muted">Nothing has been synced yet. These columns in your Google Sheet do not match:</p>
            <ColumnIssueList issues={issues} />
            <p className="text-muted">If you renamed a column by mistake, cancel and fix it in the Sheet. If this is expected, sync anyway; you will not be asked about these again.</p>
          </div>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={btnSecondary} onClick={onCancel} autoFocus>
              Cancel
            </button>
            <button type="button" className={btnPrimary} onClick={onConfirm}>
              Sync anyway
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
