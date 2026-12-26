'use client';

import { useEffect, useState } from 'react';
import { CalendarPlus, CheckCircle2, Link2Off } from 'lucide-react';
import { CALENDAR_MESSAGES } from '@/lib/calendarClient';
import { useJobs } from './Providers';
import { useToast } from './Toast';
import { Panel, btnGhost, btnPrimary } from './ui';

/** Shown in demo mode, where interviews still open a pre-filled Google Calendar event. */
export function CalendarDemoCard() {
  return (
    <Panel aria-labelledby="calendar-h" className="p-4 sm:p-5" data-testid="calendar-card">
      <h2 id="calendar-h" className="flex items-center gap-2 font-display text-lg font-semibold">
        <CalendarPlus className="h-5 w-5 text-muted" aria-hidden /> Google Calendar
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        In demo mode, “Add to Calendar” on an interview opens a pre-filled Google Calendar event. Sign in with Google and connect Calendar to add, update and remove interviews with one click.
      </p>
    </Panel>
  );
}

/** Sync Center: optional access that lets JobFlow write interviews to Google Calendar. */
export default function CalendarCard() {
  const { calendar, loadCalendar, connectCalendar, disconnectCalendar } = useJobs();
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  // Result of the Google OAuth redirect: /sync?calendar=connected
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('calendar');
    if (!result) return;
    const msg = CALENDAR_MESSAGES[result];
    if (msg) notify(msg.text, msg.kind);
    url.searchParams.delete('calendar');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [notify]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  return (
    <Panel aria-labelledby="calendar-h" className="p-4 sm:p-5" data-testid="calendar-card">
      <h2 id="calendar-h" className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold">
        <CalendarPlus className="h-5 w-5 text-muted" aria-hidden /> Google Calendar
        {calendar?.connected && (
          <span className="inline-flex items-center gap-1 rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent">
            <CheckCircle2 className="h-3 w-3" aria-hidden /> Connected
          </span>
        )}
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        {calendar?.connected
          ? `“Add to Calendar” saves interviews to ${calendar.email ?? 'your calendar'}. Nothing is added until you click it.`
          : 'Optional. “Add to Calendar” already opens a pre-filled event. Connect to add, update and remove interviews with one click. This is separate from Gmail access.'}
      </p>
      {calendar?.needsReconnect && <p className="mt-2 text-sm text-danger">Calendar access expired or was removed. Connect again.</p>}
      {calendar?.connected ? (
        <button type="button" className={`${btnGhost} mt-4`} disabled={busy} onClick={() => void run(disconnectCalendar)}>
          <Link2Off className="h-4 w-4" aria-hidden /> Disconnect Calendar
        </button>
      ) : (
        calendar?.available && (
          <button type="button" className={`${btnPrimary} mt-4`} disabled={busy} onClick={() => void run(connectCalendar)}>
            <CalendarPlus className="h-4 w-4" aria-hidden /> {busy ? 'Opening Google…' : 'Connect Calendar'}
          </button>
        )
      )}
    </Panel>
  );
}
