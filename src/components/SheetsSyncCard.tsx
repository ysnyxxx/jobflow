'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, Sheet } from 'lucide-react';
import { sheetsApi, sheetsSummary, type SheetsStatusResponse } from '@/lib/sheetsClient';
import type { SheetSyncCounts } from '@/lib/sheetSync';
import { formatDateTime, timeAgo } from '@/lib/status';
import ColumnCheckDialog, { ColumnIssueList } from './ColumnCheckDialog';
import { useJobs } from './Providers';
import { useToast } from './Toast';
import { Panel, btnPrimary } from './ui';

function Heading({ connected }: { connected?: boolean }) {
  return (
    <h2 id="sheets-h" className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold">
      <Sheet className="h-5 w-5 text-muted" aria-hidden /> Google Sheets Sync
      {connected && (
        <span className="inline-flex items-center gap-1 rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent">
          <CheckCircle2 className="h-3 w-3" aria-hidden /> Connected
        </span>
      )}
    </h2>
  );
}

const Code = ({ children }: { children: React.ReactNode }) => <code className="break-all font-mono text-xs text-fg">{children}</code>;

/** Shown in demo mode: Sheets sync writes to a signed-in account's jobs. */
export function SheetsSyncDemoCard() {
  return (
    <Panel aria-labelledby="sheets-h" className="p-4 sm:p-5" data-testid="sheets-card">
      <Heading />
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Not available in demo mode. Sign in to keep your jobs and match scores in sync with your Google Sheet. In demo mode, use Import CSV on the board.
      </p>
    </Panel>
  );
}

export default function SheetsSyncCard() {
  const { getIdToken, refresh } = useJobs();
  const { notify } = useToast();
  // undefined = loading, null = could not load
  const [status, setStatus] = useState<SheetsStatusResponse | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [toConfirm, setToConfirm] = useState<string[] | null>(null);
  const [lastRun, setLastRun] = useState<SheetSyncCounts | null>(null);

  const load = useCallback(async () => {
    const token = await getIdToken();
    if (!token) return null;
    try {
      return await sheetsApi.status(token);
    } catch {
      return null;
    }
  }, [getIdToken]);

  useEffect(() => {
    let cancelled = false;
    load().then((s) => {
      if (!cancelled) setStatus(s);
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const sync = async (confirmed: string[] = []) => {
    setToConfirm(null);
    const token = await getIdToken();
    if (!token) return;
    setBusy(true);
    try {
      const r = await sheetsApi.sync(token, confirmed);
      if (r.ok) {
        setLastRun(r);
        notify(`Google Sheets: ${sheetsSummary(r)}.`);
        await refresh();
      } else if (r.needsConfirm?.length) {
        setToConfirm(r.needsConfirm);
      } else {
        notify(r.error, 'error');
      }
      setStatus(await load());
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Something went wrong.', 'error');
    }
    setBusy(false);
  };

  if (status === undefined) {
    return (
      <Panel aria-labelledby="sheets-h" className="p-4 sm:p-5" data-testid="sheets-card" aria-busy="true">
        <Heading />
        <p className="mt-1 text-sm text-muted">Checking Google Sheets setup…</p>
      </Panel>
    );
  }

  let body: React.ReactNode;
  if (status === null) {
    body = <p className="mt-1 text-sm text-muted">Could not check the Google Sheets setup. Try reloading the page.</p>;
  } else if (!status.allowed) {
    body = (
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Google Sheets sync is limited to the account owner. Add your email to <Code>GEMINI_ALLOWED_EMAILS</Code> on the server to enable it.
      </p>
    );
  } else if (!status.configured) {
    body = (
      <div className="mt-1 text-sm text-muted">
        <p>
          Not configured yet. Set <Code>GOOGLE_SHEET_ID</Code> (the long ID in your Sheet&apos;s URL) on the server
          {status.missing && status.missing.some((m) => m !== 'GOOGLE_SHEET_ID') ? ', plus the Firebase service account variables:' : '.'}
        </p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {status.missing?.map((m) => (
            <li key={m} className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-fg">
              {m}
            </li>
          ))}
        </ul>
        {status.serviceAccount && (
          <p className="mt-2">
            Then share the Sheet (Viewer) with <Code>{status.serviceAccount}</Code>.
          </p>
        )}
      </div>
    );
  } else {
    const shown = lastRun ?? status.lastResult;
    const synced = Boolean(status.lastSyncedAt);
    body = (
      <>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          The Sheet decides which jobs exist and their score, location, link, Req ID, category and application date. Status can move forward from the Sheet, Gmail or you, and a
          change you undo stays undone until the Sheet&apos;s status changes. Notes from both sides are kept. Nothing in JobFlow is deleted.
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-subtle">Sheet</dt>
          <dd className="min-w-0">
            <a href={status.sheetUrl} target="_blank" rel="noreferrer" className="focus-ring inline-flex items-center gap-1 rounded text-fg underline underline-offset-2">
              Open Sheet <ExternalLink className="h-3 w-3" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <span className="ml-2 font-mono text-xs text-subtle">{status.range}</span>
          </dd>
          <dt className="text-subtle">Last sync</dt>
          <dd className="text-fg">
            {status.lastSyncedAt ? (
              <time dateTime={status.lastSyncedAt} title={formatDateTime(status.lastSyncedAt)}>
                {timeAgo(status.lastSyncedAt)}
              </time>
            ) : (
              'Never'
            )}
          </dd>
          {shown && (
            <>
              <dt className="text-subtle">Result</dt>
              <dd className="font-mono text-xs leading-5 text-fg" data-testid="sheets-result">
                {sheetsSummary(shown)}
              </dd>
            </>
          )}
        </dl>
        {status.lastError && (
          <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{status.lastError}</span>
          </p>
        )}
        {status.unconfirmedIssues && status.unconfirmedIssues.length > 0 && (
          <div role="alert" className="mt-3 rounded-md bg-danger-soft p-3 text-sm text-danger" data-testid="sheets-columns">
            <p className="mb-1 flex items-start gap-2 font-medium">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> The last automatic sync found column problems
            </p>
            <ColumnIssueList issues={status.unconfirmedIssues} />
            <p className="mt-2">Fix them in the Sheet, or click Sync Sheets now to confirm them.</p>
          </div>
        )}
        {status.unmapped && status.unmapped.length > 0 && !status.unconfirmedIssues?.length && (
          <p className="mt-3 text-xs text-muted">
            Columns not used: {status.unmapped.join(', ')}. Rename a column (for example to Company, Role, Location, Score, Status, Req ID, URL or Notes)
            to sync it.
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} onClick={() => void sync()} disabled={busy}>
            <RefreshCw className={`h-4 w-4 ${busy ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
            {busy ? 'Syncing…' : 'Sync Sheets now'}
          </button>
        </div>
        <p className="mt-3 text-xs text-subtle">
          {synced ? 'Also runs' : 'After the first sync it also runs'} every day between 9:00 and 10:00 AM (MYT), before Gmail.
        </p>
      </>
    );
  }

  return (
    <Panel aria-labelledby="sheets-h" className="p-4 sm:p-5" data-testid="sheets-card">
      <Heading connected={Boolean(status?.configured && status.allowed && status.lastSyncedAt && !status.lastError)} />
      {body}
      <ColumnCheckDialog issues={toConfirm} onCancel={() => setToConfirm(null)} onConfirm={() => void sync(toConfirm ?? [])} />
      <span className="sr-only" aria-live="polite">
        {busy ? 'Syncing Google Sheets' : ''}
      </span>
    </Panel>
  );
}
