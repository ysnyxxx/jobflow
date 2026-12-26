'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, Bot, Cpu, Inbox, Link2, Mail, Play, Plus, ScanText, X } from 'lucide-react';
import {
  emailIdFor,
  hasProcessed,
  matchJob,
  shouldChangeStatus,
  companiesMatch,
  type AutoTrackResult,
  type JobMatch,
  type MatchReason,
} from '@/lib/autoTrackService';
import { jobsAtSenderDomain } from '@/lib/emailDomain';
import { createMockEmails } from '@/lib/mockEmails';
import { fetchParserStatus, parseEmail, type ParseEmailResponse, type ParserStatusResponse } from '@/lib/parseEmailClient';
import { deadlineInfo, timeAgo } from '@/lib/status';
import type { EmailInput, ParserKind, PendingSuggestion } from '@/types/job';
import GmailSyncCard, { GmailSyncDemoCard } from './GmailSyncCard';
import CalendarCard, { CalendarDemoCard } from './CalendarCard';
import InterviewDetails from './InterviewDetails';
import ActionItemLinks from './ActionItemLinks';
import SheetsSyncCard, { SheetsSyncDemoCard } from './SheetsSyncCard';
import { useJobs } from './Providers';
import { useToast } from './Toast';
import { PageHeader, Panel, Skeleton, StatusBadge, btnGhost, btnPrimary, btnSecondary, inputCls } from './ui';

const MATCH_LABEL: Record<MatchReason, string> = {
  reqId: 'Req ID',
  'company+role': 'company and role',
  company: 'company (only active role there)',
  domain: 'the sender’s domain',
};

function summaryText(r: AutoTrackResult): string {
  const parts = [`${r.counts.updated} updated`, `${r.counts.pending} new suggestion${r.counts.pending === 1 ? '' : 's'}`];
  if (r.counts.duplicates) parts.push(`${r.counts.duplicates} already synced`);
  if (r.counts.ignored) parts.push(`${r.counts.ignored} skipped`);
  return parts.join(', ');
}

function ParserBadge({ parser }: { parser: ParserKind }) {
  const Icon = parser === 'gemini' ? Bot : Cpu;
  return (
    <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-xs font-medium text-muted">
      <Icon className="h-3 w-3" aria-hidden />
      {parser === 'gemini' ? 'Gemini' : 'Rule-based'}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Mode badge
// ---------------------------------------------------------------------------

function ModeBadge({ mode, status }: { mode: 'local' | 'firestore'; status: ParserStatusResponse | null | undefined }) {
  let text: string;
  let gemini = false;
  if (mode === 'local') text = 'Demo · Rule-based parser';
  else if (status === undefined) text = 'Checking parser…';
  else if (status?.geminiConfigured) {
    text = `Gemini AI active · ${status.model}`;
    gemini = true;
  } else text = 'Rule-based parser · Gemini key not set';
  const Icon = gemini ? Bot : Cpu;
  return (
    <span
      data-testid="parser-mode"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${gemini ? 'border-transparent bg-accent-soft text-accent' : 'border-line text-muted'}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {text}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Simulate sync (demo mode)
// ---------------------------------------------------------------------------

function SimulateSync() {
  const { applyAutoTrack } = useJobs();
  const { notify } = useToast();
  const emails = useMemo(() => createMockEmails(), []);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<AutoTrackResult | null>(null);

  const run = async () => {
    setResult(null);
    setProgress({ done: 0, total: emails.length });
    const items = [];
    for (const email of emails) {
      const res = await parseEmail(email, null);
      items.push({ email, parsed: res.result, parser: res.parser });
      setProgress({ done: items.length, total: emails.length });
    }
    const r = await applyAutoTrack(items);
    setProgress(null);
    if (r) {
      setResult(r);
      notify(`Email sync: ${summaryText(r)}.`);
    }
  };

  return (
    <Panel aria-labelledby="simulate-h" className="p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="simulate-h" className="flex items-center gap-2 font-display text-lg font-semibold">
            <Mail className="h-5 w-5 text-muted" aria-hidden /> Simulate email sync
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            Runs {emails.length} realistic recruiting emails through the parser: a confirmation, an assessment invite with a deadline, an interview invite,
            a rejection and one from a company you don&apos;t track yet. Matching jobs move on the board automatically.
          </p>
        </div>
        <button type="button" className={`${btnPrimary} shrink-0`} onClick={() => void run()} disabled={progress !== null}>
          <Play className="h-4 w-4" aria-hidden />
          {progress ? `Parsing ${progress.done} of ${progress.total}…` : 'Simulate email sync'}
        </button>
      </div>

      <details className="mt-4 rounded-md border border-line">
        <summary className="focus-ring cursor-pointer rounded-md px-3 py-2 text-sm font-medium text-muted hover:text-fg">See the demo inbox</summary>
        <ul className="divide-y divide-line border-t border-line">
          {emails.map((e) => (
            <li key={e.id} className="px-3 py-2">
              <p className="text-sm font-medium text-fg">{e.subject}</p>
              <p className="text-xs text-subtle">{e.from}</p>
            </li>
          ))}
        </ul>
      </details>

      <div aria-live="polite" className="mt-4 empty:hidden">
        {result && (
          <div className="rounded-md border border-line bg-surface-2 p-3" data-testid="sync-result">
            <p className="text-sm font-medium text-fg" data-testid="sync-summary">
              {summaryText(result)}
            </p>
            <ul className="mt-2 space-y-1.5 text-sm">
              {result.outcomes.map(({ item, outcome }) => (
                <li key={item.email.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted">
                  <span className="text-subtle">“{item.email.subject}”</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {outcome.kind === 'updated' && (
                    <>
                      <Link href={`/jobs/${outcome.jobId}`} className="rounded font-medium text-fg hover:text-accent focus-ring">
                        {outcome.company}
                      </Link>
                      {outcome.statusChange ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="sr-only">moved from</span>
                          <StatusBadge status={outcome.statusChange.from} />
                          <ArrowRight className="h-3 w-3" aria-hidden />
                          <span className="sr-only">to</span>
                          <StatusBadge status={outcome.statusChange.to} />
                        </span>
                      ) : (
                        <span>details updated</span>
                      )}
                    </>
                  )}
                  {outcome.kind === 'duplicate' && <span>already synced ({outcome.company})</span>}
                  {outcome.kind === 'pending' && (
                    <a href="#pending" className="rounded font-medium text-accent hover:underline focus-ring">
                      no match, added to Pending review
                    </a>
                  )}
                  {outcome.kind === 'ignored' && <span>skipped</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Paste an email
// ---------------------------------------------------------------------------

interface Preview {
  email: EmailInput & { id: string };
  response: ParseEmailResponse;
  match: JobMatch | null;
  alreadyApplied: boolean;
}

function PasteEmail({ geminiActive }: { geminiActive: boolean }) {
  const { jobs, getIdToken, applyAutoTrack } = useJobs();
  const { notify } = useToast();
  const uid = useId();
  const [form, setForm] = useState<EmailInput>({ from: '', subject: '', body: '' });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);

  const canParse = Boolean(form.subject.trim() || form.body.trim());

  const parse = async () => {
    setBusy(true);
    const email = { ...form, id: emailIdFor(form) };
    const response = await parseEmail(form, await getIdToken());
    const match = response.result.isJobRelated ? matchJob(jobs, response.result, email) : null;
    setPreview({ email, response, match, alreadyApplied: match ? hasProcessed(match.job, email.id) : false });
    setBusy(false);
  };

  const apply = async () => {
    if (!preview) return;
    setBusy(true);
    const r = await applyAutoTrack([{ email: preview.email, parsed: preview.response.result, parser: preview.response.parser }]);
    setBusy(false);
    if (!r) return;
    const o = r.outcomes[0]?.outcome;
    if (o?.kind === 'updated') notify(o.statusChange ? `${o.company} moved to ${o.statusChange.to}.` : `${o.company} updated from the email.`);
    else if (o?.kind === 'pending') notify('Added to Pending review.', 'info');
    else notify('Nothing to update.', 'info');
    setPreview(null);
    setForm({ from: '', subject: '', body: '' });
  };

  const field = (key: keyof EmailInput, label: string, hint?: string) => (
    <label htmlFor={`${uid}-${key}`} className="mb-1.5 block text-sm font-medium text-fg">
      {label}
      {hint && <span className="font-normal text-subtle"> {hint}</span>}
    </label>
  );

  const parsed = preview?.response.result;
  const change = preview?.match && parsed ? shouldChangeStatus(preview.match.job.status, parsed.event) : false;

  return (
    <Panel aria-labelledby="paste-h" className="p-4 sm:p-5">
      <h2 id="paste-h" className="flex items-center gap-2 font-display text-lg font-semibold">
        <ScanText className="h-5 w-5 text-muted" aria-hidden /> Parse a pasted email
      </h2>
      <p className="mt-1 text-sm text-muted">
        Paste a recruiting email to preview what Auto-Track would change. Nothing is saved until you apply it.
        {geminiActive ? ' The text is sent to Google Gemini for parsing.' : ' It is parsed with keyword rules on the server.'}
      </p>

      <form
        className="mt-4 grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canParse && !busy) void parse();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            {field('from', 'From', '(optional)')}
            <input id={`${uid}-from`} className={inputCls} value={form.from} placeholder="Acme Careers <jobs@acme.com>" onChange={(e) => setForm({ ...form, from: e.target.value })} />
          </div>
          <div>
            {field('subject', 'Subject')}
            <input id={`${uid}-subject`} className={inputCls} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
          </div>
        </div>
        <div>
          {field('body', 'Email body')}
          <textarea id={`${uid}-body`} rows={7} className={inputCls} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        </div>
        <div>
          <button type="submit" className={btnSecondary} disabled={!canParse || busy}>
            <ScanText className="h-4 w-4" aria-hidden /> {busy && !preview ? 'Parsing…' : 'Parse email'}
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {preview && parsed && (
          <section aria-label="Parse result" className="mt-4 rounded-md border border-line bg-surface-2 p-3 sm:p-4" data-testid="parse-preview">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-fg">{parsed.summary}</p>
              <ParserBadge parser={preview.response.parser} />
            </div>
            {preview.response.notice && <p className="mt-1 text-xs text-muted">{preview.response.notice}</p>}

            {parsed.isJobRelated && (
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                {(
                  [
                    ['Event', parsed.event ? <StatusBadge key="e" status={parsed.event} /> : '—'],
                    ['Company', parsed.company ?? '—'],
                    ['Role', parsed.role ?? '—'],
                    ['Req ID', parsed.reqId ?? '—'],
                    ['Action', parsed.actionRequired ?? '—'],
                    ['Deadline', parsed.actionDeadline ? (deadlineInfo(parsed.actionDeadline)?.label ?? parsed.actionDeadline) : '—'],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-subtle">{k}</dt>
                    <dd className="min-w-0 break-words text-fg">{v}</dd>
                  </div>
                ))}
              </dl>
            )}

            <div className="mt-3 border-t border-line pt-3 text-sm">
              {!parsed.isJobRelated ? (
                <p className="text-muted">This doesn&apos;t look like a job application email, so there is nothing to update.</p>
              ) : preview.match ? (
                <div className="space-y-1">
                  <p className="text-muted">
                    Matches{' '}
                    <Link href={`/jobs/${preview.match.job.id}`} className="rounded font-medium text-fg hover:text-accent focus-ring">
                      {preview.match.job.company} · {preview.match.job.role}
                    </Link>{' '}
                    by {MATCH_LABEL[preview.match.by]}.
                  </p>
                  {preview.alreadyApplied ? (
                    <p className="text-muted">This email was already applied.</p>
                  ) : change && parsed.event ? (
                    <p className="flex flex-wrap items-center gap-1.5 text-muted">
                      Status will change: <StatusBadge status={preview.match.job.status} />
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                      <StatusBadge status={parsed.event} />
                    </p>
                  ) : (
                    <p className="text-muted">Status stays {preview.match.job.status}; the summary, action and activity log will update.</p>
                  )}
                </div>
              ) : (
                <p className="text-muted">No tracked job matches. Applying adds it to Pending review, where you can add it as a new job.</p>
              )}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {parsed.isJobRelated && !preview.alreadyApplied && (
                <button type="button" className={btnPrimary} onClick={() => void apply()} disabled={busy}>
                  {preview.match ? 'Apply update' : 'Add to Pending review'}
                </button>
              )}
              <button type="button" className={btnGhost} onClick={() => setPreview(null)}>
                Discard
              </button>
            </div>
          </section>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Pending review
// ---------------------------------------------------------------------------

/** Native checkbox with a 24×24 px hit area (WCAG 2.2 target size). */
function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  children,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label className="inline-flex min-h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center gap-2 rounded text-sm font-medium text-fg">
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
        className="focus-ring h-4 w-4 cursor-pointer rounded accent-ink"
      />
      {children}
    </label>
  );
}

function PendingItem({ s, selected, onSelect }: { s: PendingSuggestion; selected: boolean; onSelect: (checked: boolean) => void }) {
  const { jobs, addPendingAsJob, linkPendingToJob, dismissPending } = useJobs();
  const uid = useId();
  const options = useMemo(() => {
    const atSender = new Set(jobsAtSenderDomain(jobs, s.email.from)?.jobs.map((j) => j.company));
    const related = (c: string) => (s.parsed.company && companiesMatch(c, s.parsed.company)) || atSender.has(c) ? 0 : 1;
    return [...jobs].sort((a, b) => related(a.company) - related(b.company) || a.company.localeCompare(b.company));
  }, [jobs, s.parsed.company, s.email.from]);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0" data-testid="pending-item">
      <div className="-mt-0.5">
        <Checkbox
          checked={selected}
          onChange={onSelect}
          label={`Select ${s.parsed.company ?? 'Unknown company'} · ${s.parsed.role ?? 'Unknown role'}`}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-fg">
            {s.parsed.company ?? 'Unknown company'} · {s.parsed.role ?? 'Unknown role'}
          </p>
          {s.parsed.event && <StatusBadge status={s.parsed.event} />}
          <ParserBadge parser={s.parser} />
        </div>
        <p className="mt-1 text-sm text-muted">{s.parsed.summary}</p>
        <p className="mt-0.5 text-xs text-subtle">
          “{s.email.subject}” · {s.email.from || 'unknown sender'} · {timeAgo(s.createdAt)}
        </p>
        {s.parsed.actionItem && <ActionItemLinks item={s.parsed.actionItem} company={s.parsed.company ?? 'Unknown company'} className="mt-3" />}
        {s.parsed.interviewEvent && (
          <InterviewDetails
            job={{ company: s.parsed.company ?? 'Unknown company', role: s.parsed.role ?? 'Unknown role', lastEventSummary: s.parsed.summary, actionItem: s.parsed.actionItem ?? undefined }}
            event={s.parsed.interviewEvent}
            showTime
            className="mt-3"
          />
        )}
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => void act(() => addPendingAsJob(s.id))}>
            <Plus className="h-4 w-4" aria-hidden /> Add as new job
          </button>
          <div className="flex gap-2">
            <label htmlFor={`${uid}-link`} className="sr-only">
              Link to an existing job
            </label>
            <select id={`${uid}-link`} className={`${inputCls} h-9 py-0 sm:w-64`} value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Link to existing job…</option>
              {options.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.company} · {j.role}
                </option>
              ))}
            </select>
            <button type="button" className={btnSecondary} disabled={!target || busy} onClick={() => void act(() => linkPendingToJob(s.id, target))}>
              <Link2 className="h-4 w-4" aria-hidden /> Link
            </button>
          </div>
          <button type="button" className={btnGhost} disabled={busy} onClick={() => void act(() => dismissPending(s.id))}>
            <X className="h-4 w-4" aria-hidden /> Dismiss
          </button>
        </div>
      </div>
    </li>
  );
}

function PendingReview() {
  const { pending, addPendingAsJobs, dismissPendingMany } = useJobs();
  const sorted = [...pending].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  // Derived, so items removed elsewhere (single-item buttons, another tab) drop out of the selection.
  const selected = sorted.filter((p) => picked.has(p.id)).map((p) => p.id);
  const allSelected = sorted.length > 0 && selected.length === sorted.length;

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const batch = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setPicked(new Set());
    setBusy(false);
  };
  const addTargets = selected.length ? selected : sorted.map((p) => p.id);
  return (
    <Panel aria-labelledby="pending-h" id="pending" className="scroll-mt-20 p-4 sm:p-5">
      <h2 id="pending-h" className="flex items-center gap-2 font-display text-lg font-semibold">
        <Inbox className="h-5 w-5 text-muted" aria-hidden /> Pending review
        <span className="font-mono text-sm font-normal tabular-nums text-subtle">({pending.length})</span>
      </h2>
      <p className="mt-1 text-sm text-muted">Job emails that matched none of your tracked applications.</p>
      {sorted.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No emails waiting for review.</p>
      ) : (
        <>
          <div
            role="toolbar"
            aria-label="Pending review batch actions"
            className="mt-4 flex flex-col gap-3 rounded-md border border-line bg-surface-2 p-3 sm:flex-row sm:items-center sm:justify-between"
            data-testid="pending-batch-bar"
          >
            <div className="flex items-center gap-3">
              <Checkbox
                checked={allSelected}
                indeterminate={selected.length > 0 && !allSelected}
                onChange={(on) => setPicked(on ? new Set(sorted.map((p) => p.id)) : new Set())}
              >
                Select all
              </Checkbox>
              <span className="text-xs text-muted" aria-live="polite">
                {selected.length ? `${selected.length} of ${sorted.length} selected` : `${sorted.length} email${sorted.length === 1 ? '' : 's'}`}
              </span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className={btnPrimary} disabled={busy} onClick={() => void batch(() => addPendingAsJobs(addTargets))}>
                <Plus className="h-4 w-4" aria-hidden />
                {selected.length ? `Add selected as new jobs (${selected.length})` : 'Add all as new jobs'}
              </button>
              <button type="button" className={btnSecondary} disabled={busy || !selected.length} onClick={() => void batch(() => dismissPendingMany(selected))}>
                <X className="h-4 w-4" aria-hidden /> Dismiss selected
              </button>
            </div>
          </div>
          <ul className="mt-4 divide-y divide-line">
            {sorted.map((s) => (
              <PendingItem key={s.id} s={s} selected={picked.has(s.id)} onSelect={(on) => toggle(s.id, on)} />
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function SyncCenter() {
  const { state, mode } = useJobs();
  // undefined = still checking, null = status endpoint unreachable
  const [status, setStatus] = useState<ParserStatusResponse | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    fetchParserStatus().then((s) => {
      if (!cancelled) setStatus(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Content renders after data loads, so jump to #pending once it exists.
  useEffect(() => {
    if (state === 'ready' && window.location.hash === '#pending') document.getElementById('pending')?.scrollIntoView();
  }, [state]);

  const geminiActive = mode === 'firestore' && Boolean(status?.geminiConfigured);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sync Center"
        subtitle="Auto-Track reads recruiting emails, detects status changes and updates your board."
        actions={<ModeBadge mode={mode} status={status} />}
      />

      {state === 'loading' ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading Sync Center">
          <Skeleton className="h-40" />
          <Skeleton className="h-72" />
        </div>
      ) : (
        <>
          {mode === 'local' && <SimulateSync />}
          <PasteEmail geminiActive={geminiActive} />
          <PendingReview />
          <div className="grid gap-6 lg:grid-cols-2">
            {mode === 'firestore' ? <SheetsSyncCard /> : <SheetsSyncDemoCard />}
            {mode === 'firestore' ? <GmailSyncCard /> : <GmailSyncDemoCard />}
            {mode === 'firestore' ? <CalendarCard /> : <CalendarDemoCard />}
          </div>
        </>
      )}
    </div>
  );
}
