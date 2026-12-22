'use client';

import { useState } from 'react';
import { buildFunnel, SMALL_SAMPLE, type FunnelRow } from '@/lib/funnel';
import type { JobApplication } from '@/types/job';

const VIEWS = [
  { by: 'direction', label: 'By role type', head: 'Role type' },
  { by: 'channel', label: 'By channel', head: 'Channel' },
] as const;

/** "3 · 25%" with a bar on a shared 0–100% scale. The number carries the value; the bar is for comparing rows. */
function Rate({ count, of }: { count: number; of: number }) {
  const pct = of ? Math.round((count / of) * 100) : 0;
  return (
    <div className="min-w-20">
      <p className="whitespace-nowrap tabular-nums">
        <span className="font-medium text-fg">{pct}%</span> <span className="text-xs text-subtle">({count})</span>
      </p>
      <div className="mt-1 h-1.5 w-full max-w-32 rounded-sm bg-surface-2" aria-hidden>
        <div className="h-full rounded-sm bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Cells({ row }: { row: FunnelRow }) {
  return (
    <>
      <td className="px-4 py-3 tabular-nums">{row.applied}</td>
      <td className="px-4 py-3">
        <Rate count={row.replied} of={row.applied} />
      </td>
      <td className="px-4 py-3">
        <Rate count={row.interviewed} of={row.applied} />
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums sm:px-5">{row.avgDays === null ? '—' : `${row.avgDays.toFixed(1)} days`}</td>
    </>
  );
}

/** Dashboard section: which kinds of roles, and which channels, get replies. */
export default function ReplyRates({ jobs }: { jobs: JobApplication[] }) {
  const [view, setView] = useState<(typeof VIEWS)[number]>(VIEWS[0]);
  const { rows, total } = buildFunnel(jobs, view.by);
  const small = rows.some((r) => r.applied < SMALL_SAMPLE);
  return (
    <section aria-labelledby="rates-h" className="rounded-lg border border-line bg-surface" data-testid="reply-rates">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h2 id="rates-h" className="font-display text-lg font-semibold">
            Reply rates
          </h2>
          <p className="text-xs text-subtle">An assessment, interview, offer or rejection counts as a reply. Automatic confirmations do not.</p>
        </div>
        <div role="group" aria-label="Group reply rates" className="flex shrink-0 self-start rounded-md border border-line p-0.5">
          {VIEWS.map((v) => (
            <button
              key={v.by}
              type="button"
              aria-pressed={v.by === view.by}
              onClick={() => setView(v)}
              className={`focus-ring h-7 rounded px-2.5 text-xs font-medium transition-colors ${v.by === view.by ? 'bg-ink text-ink-fg' : 'text-muted hover:text-fg'}`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>
      {total.applied === 0 ? (
        <p className="px-4 pb-5 text-sm text-muted sm:px-5">No applications yet. Rates appear once you apply.</p>
      ) : (
        <>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Reply rates table">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-line bg-surface-2 text-xs uppercase tracking-wide text-subtle">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">{view.head}</th>
                  <th scope="col" className="px-4 py-2 font-medium">Applied</th>
                  <th scope="col" className="px-4 py-2 font-medium">Replied</th>
                  <th scope="col" className="px-4 py-2 font-medium">Interview</th>
                  <th scope="col" className="whitespace-nowrap px-4 py-2 text-right font-medium sm:px-5">Avg reply</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.name}>
                    <th scope="row" className="px-4 py-3 font-medium text-fg sm:px-5">{r.name}</th>
                    <Cells row={r} />
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-line-strong">
                <tr>
                  <th scope="row" className="px-4 py-3 font-medium text-fg sm:px-5">{total.name}</th>
                  <Cells row={total} />
                </tr>
              </tfoot>
            </table>
          </div>
          {small && <p className="px-4 py-3 text-xs text-muted sm:px-5">Groups with fewer than {SMALL_SAMPLE} applications can change a lot with one reply.</p>}
        </>
      )}
    </section>
  );
}
