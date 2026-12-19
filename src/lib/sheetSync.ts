import type { JobApplication, JobInput, JobStatus } from '@/types/job';
import { appendLog, findDuplicateJob } from './autoTrackService';
import { COLUMN_ALIASES, norm, parseStatus } from './csv';
import { buildJob, normalizeInput, normalizeScore } from './jobService';

/*
 * Google Sheets → JobFlow. The Sheet is the source of truth for which jobs exist and their score,
 * location, link, Req ID and notes. Status only moves forward: a Sheet that still says "Applied"
 * never undoes an Interview that Gmail Auto-Track already recorded. Nothing is ever deleted.
 * Pure functions, so the server route and the unit tests share them.
 */

export interface SheetRow {
  /** 1-based row number in the Sheet, for messages. */
  row: number;
  input: JobInput;
  /** Which cells had a value: an empty cell never overwrites what JobFlow has. */
  has: { score: boolean; status: boolean; location: boolean };
}

export interface ParsedSheet {
  rows: SheetRow[];
  /** Rows without a company or role. */
  invalid: number;
  /** Header cells that match no JobFlow field (shown so the user can rename them). */
  unmapped: string[];
  missingRequired: ('company' | 'role')[];
}

/** Reads a values grid whose first non-empty row is the header row. */
export function parseSheet(values: string[][]): ParsedSheet {
  const start = values.findIndex((r) => r.some((c) => String(c ?? '').trim()));
  if (start < 0) return { rows: [], invalid: 0, unmapped: [], missingRequired: ['company', 'role'] };
  const headers = values[start].map((h) => String(h ?? '').trim());
  const fields = Object.keys(COLUMN_ALIASES) as (keyof JobInput)[];
  const col = Object.fromEntries(fields.map((f) => [f, headers.findIndex((h) => COLUMN_ALIASES[f].includes(norm(h)))])) as Record<keyof JobInput, number>;
  const used = new Set(Object.values(col));
  const unmapped = headers.filter((h, i) => h && !used.has(i));
  const missingRequired = (['company', 'role'] as const).filter((f) => col[f] < 0);

  const rows: SheetRow[] = [];
  let invalid = 0;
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
    const score = normalizeScore(get('score'));
    const status = get('status');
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
      }),
      has: { score: score !== null, status: Boolean(status), location: Boolean(location) },
    });
  }
  return { rows, invalid, unmapped, missingRequired };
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
  /** Invalid rows plus rows that repeat a job earlier in the Sheet. */
  skipped: number;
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

  if (has.score) set('score', input.score, 'score');
  if (has.location) set('location', input.location, 'location');
  set('url', input.url, 'link');
  set('reqId', input.reqId, 'Req ID');
  const notes = mergeNotes(job.notes, job.sheetNotes, input.notes);
  if (notes !== job.notes) {
    next.notes = notes;
    changed.push('notes');
  }
  next.sheetNotes = input.notes;

  const statusChanged = has.status && sheetShouldChangeStatus(job.status, input.status);
  if (statusChanged) next.status = input.status;

  if (!changed.length && !statusChanged) {
    // Remember the Sheet's notes even when nothing visible changed (first sync of an existing job).
    return next.sheetNotes !== job.sheetNotes ? next : null;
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

export function planSheetSync(jobs: JobApplication[], values: string[][], now: string = new Date().toISOString()): SheetSyncPlan {
  const sheet = parseSheet(values);
  const known = [...jobs];
  const seen = new Set<string>();
  const created: JobApplication[] = [];
  const updated = new Map<string, JobApplication>();
  const counts: SheetSyncCounts = { added: 0, updated: 0, unchanged: 0, skipped: sheet.invalid };

  for (const row of sheet.rows) {
    const existing = findDuplicateJob(known, row.input);
    if (existing && seen.has(existing.id)) {
      counts.skipped++; // the same job appears twice in the Sheet: the first row wins
      continue;
    }
    if (!existing) {
      const job: JobApplication = {
        ...buildJob(row.input),
        updatedAt: now,
        sheetNotes: row.input.notes,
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
      // Only a visible change counts as "updated" (remembering the Sheet's notes does not).
      if (next.updatedAt !== existing.updatedAt) counts.updated++;
      else counts.unchanged++;
    } else counts.unchanged++;
  }
  return { created, updated: [...updated.values()], counts, unmapped: sheet.unmapped, missingRequired: sheet.missingRequired };
}
