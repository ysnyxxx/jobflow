/*
 * Cheap first pass over Gmail results, before any Gemini call. It drops only mail that is clearly
 * not news about an application: job alerts, newsletters, login codes, activity digests and reminders. Anything
 * doubtful is kept, because a missed interview invite costs far more than one extra parse.
 */

export type FilterReason = 'job-alert' | 'newsletter' | 'account' | 'digest' | 'reminder' | 'own';

/** A subject that mentions the user's own application or a hiring stage is never filtered. */
const KEEP_SUBJECT =
  /\b(?:interview|assessment|coding (?:test|challenge)|online test|offer (?:letter|of employment)|job offer|shortlist(?:ed)?|unfortunately|regret|next steps?|your (?:job )?application|application (?:received|submitted|update|status|for|to)|thank(?:s| you) for (?:applying|your (?:application|interest))|you applied)\b/i;

const ALERT_SENDER = /(?:job-?alerts?|jobs?-?listings|job-?recommendations?|recommendations?|jobs-?digest)[\w.+-]*@/i;
const ALERT_SUBJECT =
  /\b(?:job alerts?|recommended (?:jobs?|roles?)|jobs? (?:recommended|recommendations|picked) for you|(?:new|more|top|latest) jobs? (?:for you|matching|near|in|from)|jobs? you (?:may|might) (?:like|be interested in)|\d+\+? (?:new )?jobs?\b)/i;

const NEWSLETTER_SENDER = /(?:newsletters?|marketing|promotions?|promo)[\w.+-]*@/i;
const NEWSLETTER_SUBJECT = /\b(?:newsletter|weekly digest|webinar)\b/i;

const ACCOUNT_SUBJECT =
  /\b(?:(?:reset|forgot|change)(?: of)? (?:your )?password|password (?:reset|change[ds]?)|verification code|security code|one[- ]time (?:password|passcode|code|pin)|otp|new (?:sign|log)[- ]?in|security alert)\b/i;

/** Jobstreet's list of jobs you applied for, e.g. "new activity in jobs you applied for". */
const JOBSTREET_SENDER = /@(?:[\w-]+\.)*(?:jobstreet|seek|jobsdb)\.[a-z.]+/i;
const DIGEST_SUBJECT = /\b(?:new|recent) activity (?:in|on) (?:the )?jobs? you(?:['’]ve| have)? applied (?:for|to)\b/i;
/** The digest normally says "Reviewing applications" for every job. With a result in it, it is parsed. */
const RESULT_IN_DIGEST =
  /\b(?:unlikely|unsuccessful|not (?:been )?(?:selected|successful|progress\w*|proceed\w*|moving)|no longer|rejected|declined|shortlist\w*|interview\w*|assessment|offer(?:ed)?|contacted|invited|position (?:filled|closed))\b/i;

/** Jobstreet's nudge about an application that was started but never submitted. */
const UNFINISHED_SUBJECT = /\bstill accepting applications\b/i;

/**
 * Sent by the user. "31 Dec at 11 works for me" is an answer, not the company's confirmation, so
 * it must never change a job.
 */
export function isOwnEmail(from: string, account: string | null | undefined): boolean {
  const address = (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
  return Boolean(account) && address === account!.trim().toLowerCase();
}

/** Why this email can be skipped without parsing, or null when it should be parsed. */
export function prefilterEmail({ from, subject, body = '' }: { from: string; subject: string; body?: string }, account?: string | null): FilterReason | null {
  if (isOwnEmail(from, account)) return 'own';
  if (JOBSTREET_SENDER.test(from) && UNFINISHED_SUBJECT.test(subject)) return 'reminder';
  if (JOBSTREET_SENDER.test(from) && DIGEST_SUBJECT.test(subject)) return RESULT_IN_DIGEST.test(body) ? null : 'digest';
  if (KEEP_SUBJECT.test(subject)) return null;
  if (ACCOUNT_SUBJECT.test(subject)) return 'account';
  if (ALERT_SENDER.test(from) || ALERT_SUBJECT.test(subject)) return 'job-alert';
  if (NEWSLETTER_SENDER.test(from) || NEWSLETTER_SUBJECT.test(subject)) return 'newsletter';
  return null;
}
