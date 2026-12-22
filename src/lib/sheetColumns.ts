/*
 * Header check for Google Sheets sync. A renamed column would otherwise be left out silently, so
 * each missing or unknown column is an "issue" the user confirms once. Shared by server and browser.
 */

export const OPTIONAL_COLUMNS = ['status', 'score', 'location', 'url', 'reqId', 'notes', 'appliedAt', 'category'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

/** "missing:score" or "unknown:Salary". */
export type ColumnIssue = `missing:${OptionalColumn}` | `unknown:${string}`;

export const NO_STATUS_COLUMN: ColumnIssue = 'missing:status';

const EFFECT: Record<OptionalColumn, { name: string; effect: string }> = {
  status: { name: 'Status', effect: 'statuses will not update, and new rows marked Skip or Ineligible would be added as To Apply' },
  score: { name: 'Score', effect: 'scores will not update, and new jobs will be unscored' },
  location: { name: 'Location', effect: 'locations will not update' },
  url: { name: 'Job link', effect: 'links will not update' },
  reqId: { name: 'Req ID', effect: 'rows are matched by company and role only' },
  notes: { name: 'Notes', effect: 'notes will not update' },
  appliedAt: { name: 'Application Date', effect: 'follow-up reminders use the confirmation email date, when there is one' },
  category: { name: 'Category', effect: 'jobs are grouped by title only in the reply rates' },
};

export function columnIssues(sheet: { missingOptional: OptionalColumn[]; unmapped: string[] }): ColumnIssue[] {
  return [...sheet.missingOptional.map((f) => `missing:${f}` as const), ...new Set(sheet.unmapped.map((h) => `unknown:${h}` as const))];
}

/** Splits issues for display: missing columns with their effect, and the names of unknown ones. */
export function describeIssues(issues: readonly string[]): { missing: { name: string; effect: string }[]; unknown: string[] } {
  return {
    missing: OPTIONAL_COLUMNS.filter((f) => issues.includes(`missing:${f}`)).map((f) => EFFECT[f]),
    unknown: issues.filter((i) => i.startsWith('unknown:')).map((i) => i.slice('unknown:'.length)),
  };
}

export interface ColumnCheck {
  /** Issues the user has not confirmed yet. */
  unconfirmed: ColumnIssue[];
  /** What to remember: confirmed issues that still exist, so a problem that comes back is asked about again. */
  accepted: ColumnIssue[];
}

export function checkColumns(issues: ColumnIssue[], accepted: readonly string[], confirmed: readonly string[] = []): ColumnCheck {
  const ok = new Set([...accepted, ...confirmed]);
  return { unconfirmed: issues.filter((i) => !ok.has(i)), accepted: issues.filter((i) => ok.has(i)) };
}
