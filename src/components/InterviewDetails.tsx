'use client';

import { useState } from 'react';
import { CalendarCheck, CalendarPlus, CalendarSync, CalendarX, Mail, Video } from 'lucide-react';
import { TIME_ZONE, dayOf, formatWhen } from '@/lib/dates';
import { buildGoogleCalendarUrl, calendarState, whenOf } from '@/lib/interview';
import type { InterviewEvent, JobApplication } from '@/types/job';
import { useJobs } from './Providers';
import { undoBtn as smallBtn } from './ui';

const primary =
  'focus-ring inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-ink px-2 text-xs font-medium text-ink-fg transition-colors hover:bg-ink-hover disabled:opacity-60';

/** "28 Dec 2026, 14:30–15:30", with the time zone when it is not the user's own. */
export function interviewTime(e: InterviewEvent): string | null {
  const when = whenOf({ ...e, status: 'confirmed' });
  if (!when) return null;
  const zone = e.timezone === TIME_ZONE || !e.startTime ? '' : ` (${e.timezone.replace(/_/g, ' ')})`;
  return `${formatWhen(when)}${e.startTime && e.endTime ? `–${e.endTime}` : ''}${zone}`;
}

const NOTES: Partial<Record<InterviewEvent['status'], string>> = { proposed: 'Proposed, not confirmed', rescheduled: 'Rescheduled', cancelled: 'Cancelled' };

/**
 * Round, interviewer and place of an interview, with buttons to join it and put it in Google
 * Calendar. Without a Calendar connection, "Add to Calendar" opens a pre-filled event instead.
 * `jobId` is missing for emails in Pending review, which are not saved as a job yet.
 */
export default function InterviewDetails({
  job,
  event: e,
  jobId,
  showTime = false,
  className = '',
}: {
  job: Pick<JobApplication, 'company' | 'role' | 'lastEventSummary' | 'actionItem'>;
  event: InterviewEvent;
  jobId?: string;
  showTime?: boolean;
  className?: string;
}) {
  const { calendar, syncCalendar, connectCalendar } = useJobs();
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  const cancelled = e.status === 'cancelled';
  const past = e.date !== null && e.date < (dayOf(new Date()) ?? '');
  const state = calendarState(e);
  const direct = Boolean(jobId && calendar?.connected);
  const link = !cancelled && !past ? buildGoogleCalendarUrl(job, e) : null;
  const time = showTime ? interviewTime(e) : null;
  const facts = [e.round, e.interviewer && `with ${e.interviewer}`, e.location].filter(Boolean).join(' · ');
  const note = NOTES[e.status];
  const label = (text: string) => `${text}: ${job.company}`;
  // The to-do next to it may already link to the same email.
  const gmailUrl = e.gmailUrl && e.gmailUrl !== job.actionItem?.gmailUrl ? e.gmailUrl : null;
  const join = !cancelled && !past ? e.meetingUrl : null;
  const canConnect = Boolean(jobId && link && calendar?.available && !calendar.connected);

  return (
    <div className={className} data-testid="interview-details">
      {(time || facts || note) && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          {time && <span className={`font-medium ${cancelled ? 'line-through' : 'text-accent'}`}>{time}</span>}
          {note && <span className={`whitespace-nowrap rounded border border-line px-1.5 py-0.5 font-medium ${cancelled ? 'text-danger' : ''}`}>{note}</span>}
          {facts && <span className="min-w-0 break-words">{facts}</span>}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">
        {join && (
          <a href={join} target="_blank" rel="noopener noreferrer" className={state === 'synced' ? primary : smallBtn} aria-label={`${label('Join Meeting')} (opens in a new tab)`}>
            <Video className="h-3.5 w-3.5" aria-hidden /> Join Meeting
          </a>
        )}
        {link && state === 'none' && direct && (
          <button type="button" className={primary} disabled={busy} onClick={() => void run(() => syncCalendar(jobId!, 'save'))} aria-label={label('Add to Calendar')}>
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Adding…' : 'Add to Calendar'}
          </button>
        )}
        {link && state === 'none' && !direct && (
          <a href={link} target="_blank" rel="noopener noreferrer" className={primary} aria-label={`${label('Add to Calendar')} (opens Google Calendar in a new tab)`}>
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden /> Add to Calendar
          </a>
        )}
        {link && state === 'outdated' && direct && (
          <button type="button" className={primary} disabled={busy} onClick={() => void run(() => syncCalendar(jobId!, 'save'))} aria-label={label('Update Calendar')}>
            <CalendarSync className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Updating…' : 'Update Calendar'}
          </button>
        )}
        {state !== 'none' && !cancelled && e.calendarHtmlLink && (
          <a href={e.calendarHtmlLink} target="_blank" rel="noopener noreferrer" className={smallBtn} aria-label={`${label('Open in Calendar')} (opens in a new tab)`}>
            <CalendarCheck className="h-3.5 w-3.5" aria-hidden /> Open in Calendar
          </a>
        )}
        {state !== 'none' && direct && (
          <button type="button" className={cancelled ? primary : smallBtn} disabled={busy} onClick={() => void run(() => syncCalendar(jobId!, 'remove'))} aria-label={label('Remove from Calendar')}>
            <CalendarX className="h-3.5 w-3.5" aria-hidden /> {cancelled ? 'Remove from Calendar' : 'Remove'}
          </button>
        )}
        {gmailUrl && (
          <a href={gmailUrl} target="_blank" rel="noopener noreferrer" className={smallBtn} aria-label={`${label('View in Gmail')} (opens in a new tab)`}>
            <Mail className="h-3.5 w-3.5" aria-hidden /> View in Gmail
          </a>
        )}
        {canConnect && (
          <button type="button" className="focus-ring rounded text-xs text-muted underline hover:text-fg" disabled={busy} onClick={() => void run(connectCalendar)}>
            {calendar?.needsReconnect ? 'Reconnect Calendar' : 'Connect Calendar'}
          </button>
        )}
      </div>
      {state === 'outdated' && !cancelled && <p className="mt-1.5 text-xs text-muted">Changed since it was added to your calendar.</p>}
    </div>
  );
}
