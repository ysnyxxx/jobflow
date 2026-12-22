import type { JobApplication, JobInput, JobStatus } from '@/types/job';
import { appendLog, findDuplicateJob, roleSimilarity } from './autoTrackService';
import { normalizeJobFields } from './jobFields';
import { mapColumns, parseStatus } from './csv';
import { OPTIONAL_COLUMNS, type OptionalColumn } from './sheetColumns';
import { buildJob, normalizeInput, normalizeScore } from './jobService';

/*
 * Google Sheets → JobFlow. The Sheet is the source of truth for which jobs exist and their score,
 * location, link, Req ID, dates, category and notes. Status only moves forward, and only when the Sheet's status
 * changed since the last sync: a Sheet that still says "Applied" never undoes an Interview that
 * Gmail Auto-Track recorded, nor re-applies a status the user undid. Nothing is ever deleted.
 * Pure functions, so the server route and the unit tests share them.
 */

export interface SheetRow {
  /** 1-based row number in the Sheet, for messages. */
  row: number;
  input: JobInput;
  /** Which cells had a value: an empty cell never overwrites what JobFlow has. For notes: whether the column exists. */
  has: { score: boolean; status: boolean; location: boolean; notes: boolean };
}

export interface ParsedSheet {
  rows: SheetRow[];
  /** Rows without a company or role. */
  invalid: number;
  /** Rows whose status says Skip or Ineligible: not imported. */
  excluded: number;
  /** Header cells that match no JobFlow field (shown so the user can rename them). */
  unmapped: string[];
  missingRequired: ('company' | 'role')[];
  missingOptional: OptionalColumn[];
}

/** Reads a values grid whose first non-empty row is the header row. */
export function parseSheet(values: string[][]): ParsedSheet {
  const start = values.findIndex((r) => r.some((c) => String(c ?? '').trim()));
  if (start < 0) return { rows: [], invalid: 0, excluded: 0, unmapped: [], missingRequired: ['company', 'role'], missingOptional: [...OPTIONAL_COLUMNS] };
  const headers = values[start].map((h) => String(h ?? '').trim());
  const col = mapColumns(headers);
  const used = new Set(Object.values(col));
  const unmapped = headers.filter((h, i) => h && !used.has(i));
  const missingRequired = (['company', 'role'] as const).filter((f) => col[f] < 0);
  const missingOptional = OPTIONAL_COLUMNS.filter((f) => col[f] < 0);

  const rows: SheetRow[] = [];
  let invalid = 0;
  let excluded = 0;
  for (let i = start + 1; i < values.length; i++) {
    const cells = values[i] ?? [];
    const get = (f: keyof JobInput) => (col[f] >= 0 ? String(cells[col[f]] ?? '').trim() : '');
    if (!cells.some((c) => String(c ?? '').trim())) continue; // blank row
    const company = get('company');
    const role = get('role');
    if (!company || !role) {
      invalid++;
      continue;
    }
    const status = get('status');
    if (SKIP_STATUS.test(status)) {
      excluded++; // "Skip (2+ yrs exp)", "Ineligible (SG Citizen/PR Only)": decided not to apply
      continue;
    }
    const score = normalizeScore(get('score'));
    const location = get('location');
    rows.push({
      row: i + 1,
      input: normalizeInput({
        company,
        role,
        location: location || 'Not specified',
        score,
        status: parseStatus(status),
        reqId: get('reqId'),
        url: get('url'),
        notes: get('notes'),
        appliedAt: get('appliedAt'),
        interviewAt: get('interviewAt'),
        category: get('category'),
      }),
      has: { score: score !== null, status: Boolean(status), location: Boolean(location), notes: col.notes >= 0 },
    });
  }
  return { rows, invalid, excluded, unmapped, missingRequired, missingOptional };
}

/** Sheet statuses meaning "not applying": such rows are not imported. */
const SKIP_STATUS = /^\s*(?:skip|skipped|ineligible|not eligible|not applying)\b/i;

/**
 * A job saved before parsing was fixed: its company is a job board ("Jobstreet Applications") or
 * holds "Company/Role", or its role is cut off ("Software Engineer was successfully").
 */
export function isBrokenJob(job: Pick<JobApplication, 'company' | 'role'>): boolean {
  const fixed = normalizeJobFields({ company: job.company, role: job.role });
  return fixed.company !== job.company;
}

/**
 * Pairs broken jobs with the one Sheet row that is clearly the same application: the closest
 * role among rows not matched to any other job, preferring rows already applied to. Ambiguous
 * cases (no row, several rows, or a row wanted by two jobs) are left alone.
 */
function repairPairs(jobs: JobApplication[], rows: SheetRow[]): Map<number, JobApplication> {
  const taken = new Set(rows.filter((r) => findDuplicateJob(jobs, r.input)).map((r) => r.row));
  const matchedJobs = new Set(rows.map((r) => findDuplicateJob(jobs, r.input)?.id).filter(Boolean));
  const free = rows.filter((r) => !taken.has(r.row));
  const wanted = new Map<number, JobApplication[]>();
  for (const job of jobs) {
    if (matchedJobs.has(job.id) || !isBrokenJob(job)) continue;
    const role = normalizeJobFields({ company: job.company, role: job.role }).role ?? job.role;
    let cands = free.filter((r) => roleSimilarity(role, r.input.role) >= 0.8);
    if (cands.length > 1) cands = cands.filter((r) => r.has.status && r.input.status !== 'To Apply');
    if (cands.length !== 1) continue;
    wanted.set(cands[0].row, [...(wanted.get(cands[0].row) ?? []), job]);
  }
  return new Map([...wanted].filter(([, js]) => js.length === 1).map(([row, js]) => [row, js[0]]));
}

const ORDER: Partial<Record<JobStatus, number>> = { 'To Apply': 0, Applied: 1, Assessment: 2, Interview: 3, Offer: 4 };

/** Whether the Sheet's status should replace the job's. Never moves a job backwards. */
export function sheetShouldChangeStatus(current: JobStatus, sheet: JobStatus): boolean {
  if (sheet === current) return false;
  if (current === 'Offer' || current === 'Rejected') return false; // a final outcome in JobFlow wins
  if (sheet === 'Rejected' || sheet === 'On Hold') return true;
  if (current === 'On Hold') return sheet !== 'To Apply';
  return (ORDER[sheet] ?? 0) > (ORDER[current] ?? 0);
}

/**
 * Notes: the Sheet's text first, then anything written in JobFlow that is not the Sheet's text
 * from the last sync, so neither side's notes are lost.
 */
export function mergeNotes(current: string | undefined, lastSheet: string | undefined, sheet: string | undefined): string | undefined {
  let appPart = (current ?? '').trim();
  const previous = (lastSheet ?? '').trim();
  const next = (sheet ?? '').trim();
  if (previous && appPart.startsWith(previous)) appPart = appPart.slice(previous.length).trim();
  if (next && (appPart === next || appPart.startsWith(next))) appPart = appPart.slice(next.length).trim();
  const merged = [next, appPart].filter(Boolean).join('\n\n');
  return merged || undefined;
}

export interface SheetSyncCounts {
  added: number;
  updated: number;
  unchanged: number;
  /** Invalid rows, Skip/Ineligible rows, and rows that repeat a job earlier in the Sheet. */
  skipped: number;
  /** New rows not added because the Status column is missing and the user has not confirmed that. */
  held?: number;
}

export interface SheetSyncPlan {
  created: JobApplication[];
  updated: JobApplication[];
  counts: SheetSyncCounts;
  unmapped: string[];
  missingRequired: ('company' | 'role')[];
}

/** Applies one Sheet row to an existing job. Returns null when nothing changes. */
function applyRow(job: JobApplication, { input, has }: SheetRow, now: string): JobApplication | null {
  const next: JobApplication = { ...job };
  const changed: string[] = [];
  const set = <K extends keyof JobApplication>(key: K, value: JobApplication[K], label: string) => {
    if (value === undefined || value === next[key]) return;
    next[key] = value;
    changed.push(label);
  };

  if (isBrokenJob(job)) {
    set('company', input.company, 'company');
    set('role', input.role, 'role');
  }
  if (has.score) set('score', input.score, 'score');
  if (has.location) set('location', input.location, 'location');
  set('url', input.url, 'link');
  set('reqId', input.reqId, 'Req ID');
  set('interviewAt', input.interviewAt, 'interview date');
  // Filling in a first application date, or a category, is not worth an activity entry on every job.
  if (job.appliedAt) set('appliedAt', input.appliedAt, 'application date');
  const quiet = next.appliedAt !== (input.appliedAt ?? next.appliedAt) || next.category !== (input.category ?? next.category);
  next.appliedAt = input.appliedAt ?? next.appliedAt;
  next.category = input.category ?? next.category;
  // Without a Notes column (renamed or removed), the notes from the last sync are kept.
  if (has.notes) {
    const notes = mergeNotes(job.notes, job.sheetNotes, input.notes);
    if (notes !== job.notes) {
      next.notes = notes;
      changed.push('notes');
    }
    next.sheetNotes = input.notes;
  }

  next.sheetStatus = has.status ? input.status : (job.sheetStatus ?? 'To Apply');
  const statusChanged = has.status && input.status !== job.sheetStatus && sheetShouldChangeStatus(job.status, input.status);
  if (statusChanged) next.status = input.status;

  if (!changed.length && !statusChanged) {
    // Remember the Sheet's notes and status even when nothing visible changed.
    return quiet || next.sheetNotes !== job.sheetNotes || next.sheetStatus !== job.sheetStatus ? next : null;
  }
  next.updatedAt = now;
  const parts = [...(statusChanged ? [`status ${job.status} → ${input.status}`] : []), ...changed];
  next.activityLog = appendLog(job, {
    source: 'sheet',
    event: statusChanged ? input.status : 'Updated',
    summary: `Updated from Google Sheets: ${parts.join(', ')}`,
    timestamp: now,
    ...(statusChanged ? { fromStatus: job.status, toStatus: input.status } : {}),
  });
  return next;
}

export function planSheetSync(
  jobs: JobApplication[],
  values: string[][],
  now: string = new Date().toISOString(),
  /** false = only update existing jobs; new rows count as held. */
  { addRows = true }: { addRows?: boolean } = {},
): SheetSyncPlan {
  const sheet = parseSheet(values);
  const known = [...jobs];
  const seen = new Set<string>();
  const created: JobApplication[] = [];
  const updated = new Map<string, JobApplication>();
  const counts: SheetSyncCounts = { added: 0, updated: 0, unchanged: 0, skipped: sheet.invalid + sheet.excluded };
  const repairs = repairPairs(jobs, sheet.rows);

  for (const row of sheet.rows) {
    const existing = findDuplicateJob(known, row.input) ?? repairs.get(row.row) ?? null;
    if (existing && seen.has(existing.id)) {
      counts.skipped++; // the same job appears twice in the Sheet: the first row wins
      continue;
    }
    if (!existing && !addRows) {
      counts.held = (counts.held ?? 0) + 1;
      continue;
    }
    if (!existing) {
      const job: JobApplication = {
        ...buildJob(row.input),
        updatedAt: now,
        sheetNotes: row.input.notes,
        sheetStatus: row.input.status,
        activityLog: appendLog({}, { source: 'sheet', event: 'Imported', summary: 'Added from Google Sheets', timestamp: now }),
      };
      created.push(job);
      known.push(job);
      seen.add(job.id);
      counts.added++;
      continue;
    }
    seen.add(existing.id);
    const next = applyRow(existing, row, now);
    if (next) {
      updated.set(next.id, next);
      // Only a visible change counts as "updated" (remembering the Sheet's notes and status does not).
      if (next.updatedAt !== existing.updatedAt) counts.updated++;
      else counts.unchanged++;
    } else counts.unchanged++;
  }
  return { created, updated: [...updated.values()], counts, unmapped: sheet.unmapped, missingRequired: sheet.missingRequired };
}
