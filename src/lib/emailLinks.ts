import type { ActionItem, ActionItemType, CandidateLink, EmailInput } from '@/types/job';

/*
 * Links in emails. The code extracts and numbers them, and Gemini only picks a number, so a saved
 * URL is always one that was really in the email.
 */

export const ACTION_TYPES: readonly ActionItemType[] = ['assessment', 'form', 'interview_booking'];

const MAX_LINKS = 25;

/** True for absolute http(s) URLs only: no javascript:, data:, mailto: or relative links. */
export function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4000) return false;
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.');
  } catch {
    return false;
  }
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const NOISE_HOST =
  /(?:^|\.)(?:facebook\.com|fb\.com|instagram\.com|twitter\.com|x\.com|t\.co|youtube\.com|youtu\.be|tiktok\.com|pinterest\.com|threads\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|w3\.org|schema\.org|doubleclick\.net|google-analytics\.com|play\.google\.com|apps\.apple\.com|itunes\.apple\.com)$/i;
const NOISE_PATH = /\.(?:png|jpe?g|gif|svg|webp|ico|bmp|css|woff2?)$|\b(?:unsubscribe|opt-?out|privacy(?:-?(?:policy|notice))?|cookie(?:s|-?policy)?|terms(?:-?(?:of-?(?:use|service)|and-?conditions))?|email-?preferences|open\.aspx|pixel)\b/i;
const NOISE_TEXT = /unsubscribe|opt[- ]?out|privacy|cookie|terms (?:of|and|&)|^terms$|(?:manage|update|email) (?:your )?(?:email )?(?:preferences|notifications|settings)|view (?:this email )?in (?:your )?browser|退订|取消订阅|隐私/i;

function isNoise(url: string, text: string): boolean {
  const u = new URL(url);
  if (NOISE_HOST.test(u.hostname) || NOISE_PATH.test(u.pathname) || NOISE_TEXT.test(text)) return true;
  return /(?:^|\.)linkedin\.com$/i.test(u.hostname) && /^\/(?:comm\/)?(?:in|company|school|showcase)\//i.test(u.pathname);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, hex?: string, dec?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const visibleText = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function urlsInText(text: string): string[] {
  return (text.match(/\bhttps?:\/\/[^\s<>"'）】]+/gi) ?? []).map((raw) => {
    const url = raw.replace(/[.,;:!?\]]+$/, '');
    // "(https://x.example/a)" ends with a bracket that is not part of the link.
    return url.endsWith(')') && !url.includes('(') ? url.replace(/\)+$/, '') : url;
  });
}

/** Useful links of an email, without duplicates and noise, numbered from 1. Plain text is used when the HTML has none. */
export function extractCandidateLinks(html: string | null | undefined, plainText?: string | null): CandidateLink[] {
  const found = new Map<string, { url: string; text: string }>();
  const add = (raw: string, text: string) => {
    const url = raw.trim();
    if (!isSafeHttpUrl(url)) return;
    const key = new URL(url).href;
    const seen = found.get(key);
    // An image button often repeats as a text link: keep the wording. Noise wording also counts.
    if (!seen) found.set(key, { url, text });
    else if (!seen.text) seen.text = text;
  };
  const useful = () => [...found.values()].filter((l) => !isNoise(l.url, l.text));

  if (html) {
    const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ');
    const rest = body.replace(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi, (_, attrs: string, inner: string) => {
      const href = attrs.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
      const label = visibleText(inner) || visibleText(inner.match(/\balt\s*=\s*"([^"]*)"/i)?.[1] ?? '');
      if (href) add(decodeEntities(href[1] ?? href[2] ?? href[3]), label.slice(0, 120));
      return ' ';
    });
    for (const url of urlsInText(visibleText(rest))) add(url, '');
  }
  if (!useful().length && plainText) for (const url of urlsInText(plainText)) add(url, '');
  return useful()
    .slice(0, MAX_LINKS)
    .map((l, i) => ({ id: i + 1, ...l }));
}

/**
 * How a link is shown to Gemini: number, wording and address without the query or long codes.
 * Test links often log you in, so the full URL stays out of the prompt.
 */
export function describeLink({ id, url, text }: CandidateLink): string {
  const u = new URL(url);
  const path = u.pathname
    .split('/')
    .map((s) => (s.length > 20 || (s.length > 7 && /\d/.test(s)) ? '…' : s))
    .join('/')
    .slice(0, 80);
  const label = text.replace(/https?:\/\/\S+/g, '').trim();
  return `[${id}] ${label ? `"${label}" ` : ''}${u.hostname}${path === '/' ? '' : path}`;
}

/** The exact URL behind the number Gemini picked, or null for a number that was not offered. */
export function resolveLink(links: readonly CandidateLink[], id: unknown): string | null {
  const url = typeof id === 'number' ? links.find((l) => l.id === id)?.url : undefined;
  return isSafeHttpUrl(url) ? url : null;
}

/** Opens the thread in Gmail, archived or not. `account` picks the right one when several are signed in. */
export function gmailThreadUrl(threadId: string | null | undefined, account?: string | null): string | null {
  if (!threadId || !/^[\w-]+$/.test(threadId)) return null;
  return `https://mail.google.com/mail/u/0/${account ? `?authuser=${encodeURIComponent(account)}` : ''}#all/${threadId}`;
}

export function isGmailUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('https://mail.google.com/mail/');
}

/** Null when there is nothing to open. */
export function buildActionItem(
  email: Pick<EmailInput, 'links' | 'gmailUrl'>,
  raw: { type: unknown; linkId?: unknown; deadline: string | null; summary: string | null },
): ActionItem | null {
  const type = ACTION_TYPES.find((t) => t === raw.type);
  if (!type) return null;
  const url = resolveLink(email.links ?? [], raw.linkId);
  const gmailUrl = email.gmailUrl ?? null;
  return url || gmailUrl ? { type, url, deadline: raw.deadline, summary: raw.summary, gmailUrl } : null;
}

export function actionItemFromUnknown(value: unknown): ActionItem | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const type = ACTION_TYPES.find((t) => t === v.type);
  const text = (x: unknown) => (typeof x === 'string' && x ? x : null);
  if (!type) return undefined;
  return { type, url: isSafeHttpUrl(v.url) ? v.url : null, deadline: text(v.deadline), summary: text(v.summary), gmailUrl: isGmailUrl(v.gmailUrl) ? v.gmailUrl : null };
}

/** A reminder without a link does not remove the link from the first email. */
export function mergeActionItem(old: ActionItem | undefined, next: ActionItem): ActionItem {
  return old?.url && !next.url && old.type === next.type ? { ...old, deadline: next.deadline ?? old.deadline } : next;
}
