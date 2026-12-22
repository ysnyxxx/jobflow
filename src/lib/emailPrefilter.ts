/*
 * Cheap first pass over Gmail results, before any Gemini call. It drops only mail that is clearly
 * not about an application the user made: job alerts, newsletters and login codes. Anything
 * doubtful is kept, because a missed interview invite costs far more than one extra parse.
 */

export type FilterReason = 'job-alert' | 'newsletter' | 'account';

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

/** Why this email can be skipped without parsing, or null when it should be parsed. */
export function prefilterEmail({ from, subject }: { from: string; subject: string }): FilterReason | null {
  if (KEEP_SUBJECT.test(subject)) return null;
  if (ACCOUNT_SUBJECT.test(subject)) return 'account';
  if (ALERT_SENDER.test(from) || ALERT_SUBJECT.test(subject)) return 'job-alert';
  if (NEWSLETTER_SENDER.test(from) || NEWSLETTER_SUBJECT.test(subject)) return 'newsletter';
  return null;
}
