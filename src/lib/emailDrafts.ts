import type { JobApplication } from '@/types/job';
import { appliedDay } from './applicationHistory';
import { formatWhen } from './dates';

/* Email text for the user to copy. JobFlow never sends email. */

export type DraftKind = 'application' | 'afterInterview' | 'confirmInterview';

export const DRAFT_LABELS: Record<DraftKind, string> = {
  application: 'Follow up on an application',
  afterInterview: 'Follow up after an interview',
  confirmInterview: 'Confirm an interview time',
};

/** The draft that fits the job's stage. */
export function suggestedDraft(job: JobApplication, today: string): DraftKind {
  if (job.status !== 'Interview') return 'application';
  return job.interviewAt && job.interviewAt.slice(0, 10) < today ? 'afterInterview' : 'confirmInterview';
}

export function draftEmail(job: JobApplication, kind: DraftKind, name?: string | null): { subject: string; body: string } {
  const team = /^unknown company$/i.test(job.company) ? 'Hiring Team' : `${job.company} Hiring Team`;
  const role = /^unknown role$/i.test(job.role) ? 'the position I applied for' : `the ${job.role} position`;
  const title = /^unknown role$/i.test(job.role) ? 'my application' : job.role;
  const ref = job.reqId ? ` (Req ID: ${job.reqId})` : '';
  const applied = appliedDay(job);
  const [day, time] = job.interviewAt ? [formatWhen(job.interviewAt.slice(0, 10), 'long'), job.interviewAt.slice(11)] : [null, ''];

  let subject: string;
  let paragraphs: string[];
  if (kind === 'application') {
    subject = `Following up on my application: ${title}${ref}`;
    paragraphs = [
      `I applied for ${role}${ref}${applied ? ` on ${formatWhen(applied, 'long')}` : ''}, and I would like to ask if there is any update on my application.`,
      'I am still very interested in this opportunity. Please let me know if you need any more information from me.',
    ];
  } else if (kind === 'afterInterview') {
    subject = `Following up after my interview: ${title}${ref}`;
    paragraphs = [
      `Thank you again for speaking with me about ${role}${ref}${day ? ` on ${day}` : ''}. I enjoyed learning more about the team and the work.`,
      'I am still very interested, and I would like to ask if there is any update on the next steps.',
    ];
  } else {
    subject = `Interview confirmation: ${title}${ref}`;
    paragraphs = [
      `Thank you for inviting me to interview for ${role}${ref}.`,
      day
        ? `I confirm that I am available on ${day}${time ? ` at ${time}` : ''}. Please let me know if there is anything I should prepare.`
        : 'I am available at these times:\n- [option 1]\n- [option 2]\n\nPlease let me know which works best for you.',
    ];
  }
  return { subject, body: [`Dear ${team},`, ...paragraphs, 'Thank you for your time.', `Kind regards,\n${name?.trim() || '[Your name]'}`].join('\n\n') };
}
