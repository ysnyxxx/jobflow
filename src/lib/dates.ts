/*
 * Calendar days as "YYYY-MM-DD" strings, in one time zone, so the server (UTC) and the browser
 * agree on which day an email arrived or a job was applied to.
 */

export const TIME_ZONE = 'Asia/Kuala_Lumpur';

const DAY_MS = 24 * 60 * 60 * 1000;
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The calendar day of a moment, or null for an invalid date. */
export function dayOf(moment: Date | string): string | null {
  const d = typeof moment === 'string' ? new Date(moment) : moment;
  return Number.isNaN(d.getTime()) ? null : dayFormat.format(d);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY_MS);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function validDay(y: number, m: number, d: number): string | undefined {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  return date.toISOString().slice(0, 10);
}

/** Reads "2026-12-16", "16/12/2026" (day first), "16 Dec 2026" or "Dec 16, 2026". Anything else is undefined. */
export function normalizeDay(value: string | null | undefined): string | undefined {
  const v = value?.trim() ?? '';
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m) return validDay(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?!\d)/);
  if (m) return validDay(+m[3], +m[2], +m[1]);
  m = v.match(/^(\d{1,2})[\s-]+([A-Za-z]{3})[a-z]*[\s,-]+(\d{4})(?!\d)/);
  if (m) return validDay(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = v.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})(?!\d)/);
  return m ? validDay(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]) : undefined;
}

/** A day with an optional time: "2026-12-28" or "2026-12-28T14:30". */
export function normalizeWhen(value: string | null | undefined): string | undefined {
  const day = normalizeDay(value);
  if (!day) return undefined;
  const t = value!.match(/[T\s](\d{2}):(\d{2})/);
  return t && +t[1] < 24 && +t[2] < 60 ? `${day}T${t[1]}:${t[2]}` : day;
}

/** "28 Dec 2026" or "28 Dec 2026, 14:30". */
export function formatWhen(when: string, month: 'short' | 'long' = 'short'): string {
  const date = new Date(`${when.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month, year: 'numeric', timeZone: 'UTC' });
  return when.length > 10 ? `${date}, ${when.slice(11)}` : date;
}
