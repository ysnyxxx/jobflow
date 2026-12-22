'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Link2Off, MailPlus, RefreshCw } from 'lucide-react';
import { CALLBACK_MESSAGES, gmailApi, type GmailStatusResponse } from '@/lib/gmailClient';
import { syncSummary, type SyncCounts } from '@/lib/syncCounts';
import { formatDateTime, timeAgo } from '@/lib/status';
import { useJobs } from './Providers';
import { useToast } from './Toast';
import { Panel, btnGhost, btnPrimary } from './ui';

/** Where every scanned email went, plus what is still waiting and why. */
export function SyncReport({ counts: c }: { counts: SyncCounts }) {
  const waiting = (c.deferred ?? 0) + (c.failed ?? 0);
  const groups: [label: string, value: number | undefined, tone?: string][] = [
    ['Scanned', c.checked],
    ['Updated', c.updated],
    ['To review', c.pendingAdded],
    ['Filtered out', c.filtered],
    ['Not job-related', c.ignored],
    ['Already handled', c.known],
    ['Queued', c.deferred, c.deferred ? 'text-accent' : undefined],
    ['Failed', c.failed, c.failed ? 'text-danger' : undefined],
  ];
  return (
    <div className="mt-3">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4" data-testid="gmail-result" aria-label="Last sync result">
        {groups.map(([label, value, tone = 'text-fg']) =>
          value === undefined ? null : (
            <div key={label} className="flex flex-col-reverse bg-surface px-3 py-2">
              <dt className="text-xs text-subtle">{label}</dt>
              <dd className={`font-mono text-base tabular-nums ${tone}`}>{value}</dd>
            </div>
          ),
        )}
      </dl>
      {waiting > 0 && (
        <p className="mt-2 text-xs text-muted">
          {waiting} email{waiting === 1 ? ' is' : 's are'} waiting and will be read first by the next sync. Click Sync now to continue without waiting for it.
        </p>
      )}
      {c.warning && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-danger" data-testid="gmail-warning">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            {c.warning}
            {c.rulesUsed ? ` (${c.rulesUsed} read by rules)` : ''}
          </span>
        </p>
      )}
    </div>
  );
}

function Heading({ connected }: { connected?: boolean }) {
  return (
    <h2 id="gmail-h" className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold">
      <CalendarClock className="h-5 w-5 text-muted" aria-hidden /> Gmail Auto-Sync
      {connected && (
        <span className="inline-flex items-center gap-1 rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent">
          <CheckCircle2 className="h-3 w-3" aria-hidden /> Connected
        </span>
      )}
    </h2>
  );
}

/** Shown in demo mode: Gmail sync needs a signed-in account. */
export function GmailSyncDemoCard() {
  return (
    <Panel aria-labelledby="gmail-h" className="p-4 sm:p-5" data-testid="gmail-card">
      <Heading />
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Not available in demo mode. Sign in with Google to connect Gmail (read-only) and let Auto-Track check your inbox every morning between 9:00 and 10:00 AM (MYT).
      </p>
    </Panel>
  );
}

export default function GmailSyncCard() {
  const { getIdToken, refresh } = useJobs();
  const { notify } = useToast();
  // undefined = loading, null = could not load
  const [status, setStatus] = useState<GmailStatusResponse | null | undefined>(undefined);
  const [busy, setBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null);
  const [lastRun, setLastRun] = useState<SyncCounts | null>(null);

  const load = useCallback(async () => {
    const token = await getIdToken();
    if (!token) return null;
    try {
      return await gmailApi.status(token);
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

  // Result of the Google OAuth redirect: /sync?gmail=connected
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('gmail');
    if (!result) return;
    const msg = CALLBACK_MESSAGES[result];
    if (msg) notify(msg.text, msg.kind);
    url.searchParams.delete('gmail');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [notify]);

  const run = async (kind: 'connect' | 'sync' | 'disconnect') => {
    const token = await getIdToken();
    if (!token) return;
    setBusy(kind);
    try {
      if (kind === 'connect') {
        const { url } = await gmailApi.connect(token);
        window.location.assign(url);
        return; // leaving the page
      }
      if (kind === 'disconnect') {
        await gmailApi.disconnect(token);
        setLastRun(null);
        notify('Gmail disconnected. Access was revoked at Google.', 'info');
      } else {
        const r = await gmailApi.sync(token);
        if (r.ok) {
          setLastRun(r);
          notify(`Gmail sync: ${syncSummary(r)}.`, r.failed ? 'info' : 'success');
          await refresh();
        } else {
          notify(r.error, 'error');
        }
      }
      setStatus(await load());
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Something went wrong.', 'error');
    }
    setBusy(null);
  };

  if (status === undefined) {
    return (
      <Panel aria-labelledby="gmail-h" className="p-4 sm:p-5" data-testid="gmail-card" aria-busy="true">
        <Heading />
        <p className="mt-1 text-sm text-muted">Checking Gmail connection…</p>
      </Panel>
    );
  }

  let body: React.ReactNode;
  if (status === null) {
    body = <p className="mt-1 text-sm text-muted">Could not check the Gmail connection. Try reloading the page.</p>;
  } else if (!status.allowed) {
    body = (
      <p className="mt-1 max-w-2xl text-sm text-muted">
        Gmail sync is limited to the account owner. Add your email to <code className="font-mono text-xs">GEMINI_ALLOWED_EMAILS</code> on the server to enable it.
      </p>
    );
  } else if (!status.configured) {
    body = (
      <div className="mt-1 text-sm text-muted">
        <p>Gmail sync is not configured on this server yet. Missing environment variables:</p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {status.missing?.map((m) => (
            <li key={m} className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-fg">
              {m}
            </li>
          ))}
        </ul>
        <p className="mt-2">Setup steps are in the README under Auto-Track → Phase 2.</p>
      </div>
    );
  } else if (!status.connected) {
    body = (
      <>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Not connected. Connect Gmail with read-only access: JobFlow can read recruiting emails from the last 3 days but can never send, change or
          delete mail. Once connected, Auto-Track runs every morning between 9:00 and 10:00 AM (MYT).
        </p>
        <button type="button" className={`${btnPrimary} mt-4`} onClick={() => void run('connect')} disabled={busy !== null}>
          <MailPlus className="h-4 w-4" aria-hidden /> {busy === 'connect' ? 'Opening Google…' : 'Connect Gmail'}
        </button>
      </>
    );
  } else {
    const shown = lastRun ?? status.lastResult;
    body = (
      <>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-subtle">Account</dt>
          <dd className="min-w-0 break-words text-fg">{status.email}</dd>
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
        </dl>
        {shown && <SyncReport counts={shown} />}
        {(status.needsReconnect || status.lastError) && (
          <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {status.needsReconnect ? 'Gmail access expired or was revoked. Connect again to resume syncing.' : status.lastError}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {status.needsReconnect ? (
            <button type="button" className={btnPrimary} onClick={() => void run('connect')} disabled={busy !== null}>
              <MailPlus className="h-4 w-4" aria-hidden /> Reconnect Gmail
            </button>
          ) : (
            <button type="button" className={btnPrimary} onClick={() => void run('sync')} disabled={busy !== null}>
              <RefreshCw className={`h-4 w-4 ${busy === 'sync' ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
              {busy === 'sync' ? 'Syncing…' : 'Sync now'}
            </button>
          )}
          <button type="button" className={btnGhost} onClick={() => void run('disconnect')} disabled={busy !== null}>
            <Link2Off className="h-4 w-4" aria-hidden /> {busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      </>
    );
  }

  return (
    <Panel aria-labelledby="gmail-h" className="p-4 sm:p-5" data-testid="gmail-card">
      <Heading connected={status?.connected} />
      {body}
      {status?.connected && <p className="mt-3 text-xs text-subtle">Runs automatically every day between 9:00 and 10:00 AM (MYT).</p>}
      <span className="sr-only" aria-live="polite">
        {busy === 'sync' ? 'Syncing Gmail' : ''}
      </span>
    </Panel>
  );
}
