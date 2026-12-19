import Papa from 'papaparse';
import { JOB_STATUSES, type JobApplication, type JobInput, type JobStatus } from '@/types/job';
import { buildJob, normalizeInput, normalizeScore } from './jobService';
import { appendLog, pickAutoFields } from './autoTrackService';

/** Column headers used for export. Import accepts these plus common aliases. */
export const CSV_HEADERS = ['Company', 'Role', 'Req ID', 'Location', 'Score', 'Current Status', 'URL', 'Notes', 'Updated At'] as const;

/** Header names accepted for each field, in CSV import and Google Sheets sync. */
export const COLUMN_ALIASES: Record<keyof JobInput, string[]> = {
  company: ['company', 'company name', 'employer', 'organisation', 'organization'],
  role: ['role', 'position', 'title', 'job title', 'job', 'job role', 'position title'],
  reqId: ['req id', 'reqid', 'req', 'requisition id', 'job id', 'reference'],
  location: ['location', 'city', 'office'],
  score: ['score', 'match score', 'match', 'rating', 'priority'],
  status: ['current status', 'status', 'stage', 'application status'],
  url: ['url', 'link', 'job url', 'job link', 'posting'],
  notes: ['notes', 'note', 'comments', 'comment'],
};

export const norm = (s: string) => s.trim().toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ');

export function toCsv(jobs: JobApplication[]): string {
  return Papa.unparse({
    fields: [...CSV_HEADERS],
    data: jobs.map((j) => [j.company, j.role, j.reqId ?? '', j.location, j.score === null ? '' : j.score.toFixed(1), j.status, j.url ?? '', j.notes ?? '', j.updatedAt]),
  });
}

export function parseStatus(value: string | undefined): JobStatus {
  const v = norm(value ?? '');
  const match = JOB_STATUSES.find((s) => norm(s) === v);
  if (match) return match;
  if (/offer/.test(v)) return 'Offer';
  if (/interview/.test(v)) return 'Interview';
  if (/assess|test|oa\b|hackerrank|take ?home/.test(v)) return 'Assessment';
  if (/reject|declin|unsuccessful/.test(v)) return 'Rejected';
  if (/hold|paused|freeze/.test(v)) return 'On Hold';
  if (/applied|submitted/.test(v)) return 'Applied';
  return 'To Apply';
}

export interface ParsedCsv {
  rows: JobInput[];
  /** Rows dropped because Company or Role was missing. */
  invalid: number;
}

export function parseJobsCsv(text: string): ParsedCsv {
  const result = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: 'greedy' });
  const headers = result.meta.fields ?? [];
  const columnFor = (field: keyof JobInput) => headers.find((h) => COLUMN_ALIASES[field].includes(norm(h)));
  const cols = Object.fromEntries((Object.keys(COLUMN_ALIASES) as (keyof JobInput)[]).map((f) => [f, columnFor(f)])) as Record<keyof JobInput, string | undefined>;
  const get = (row: Record<string, string>, f: keyof JobInput) => (cols[f] ? (row[cols[f]!] ?? '').trim() : '');

  let invalid = 0;
  const rows: JobInput[] = [];
  for (const row of result.data) {
    const company = get(row, 'company');
    const role = get(row, 'role');
    if (!company || !role) {
      invalid++;
      continue;
    }
    rows.push(
      normalizeInput({
        company,
        role,
        location: get(row, 'location') || 'Unspecified',
        score: normalizeScore(get(row, 'score')),
        status: parseStatus(get(row, 'status')),
        reqId: get(row, 'reqId'),
        url: get(row, 'url'),
        notes: get(row, 'notes'),
      }),
    );
  }
  return { rows, invalid };
}

export interface MergeResult {
  /** Records to write (new and updated). */
  toSave: JobApplication[];
  added: number;
  updated: number;
  unchanged: number;
}

const keyOf = (j: Pick<JobInput, 'company' | 'role'>) => `${norm(j.company)}::${norm(j.role)}`;

/**
 * Upsert rule: a row matches an existing record by Req ID when the row has one,
 * otherwise by Company + Role (case-insensitive). Matches are updated, others added.
 */
export function mergeImportedJobs(existing: JobApplication[], incoming: JobInput[]): MergeResult {
  const byReq = new Map<string, JobApplication>();
  const byKey = new Map<string, JobApplication>();
  for (const j of existing) {
    if (j.reqId) byReq.set(norm(j.reqId), j);
    byKey.set(keyOf(j), j);
  }

  const toSave: JobApplication[] = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const row of incoming) {
    const match = (row.reqId && byReq.get(norm(row.reqId))) || byKey.get(keyOf(row));
    if (!match) {
      const built = buildJob(row);
      const job: JobApplication = {
        ...built,
        activityLog: appendLog({}, { source: 'csv', event: 'Imported', summary: 'Added from CSV import', timestamp: built.updatedAt }),
      };
      toSave.push(job);
      if (job.reqId) byReq.set(norm(job.reqId), job);
      byKey.set(keyOf(job), job);
      added++;
      continue;
    }
    // Keep existing optional values when the CSV cell is blank.
    const merged: JobInput = {
      company: row.company,
      role: row.role,
      location: row.location === 'Unspecified' ? match.location : row.location,
      score: row.score ?? match.score,
      status: row.status,
      reqId: row.reqId ?? match.reqId,
      url: row.url ?? match.url,
      notes: row.notes ?? match.notes,
    };
    const { id: _id, updatedAt: _u, ...current } = match;
    void _id;
    void _u;
    if (JSON.stringify(normalizeInput(merged)) === JSON.stringify(normalizeInput(current))) {
      unchanged++;
      continue;
    }
    const built = buildJob(merged, match.id);
    const statusChanged = built.status !== match.status;
    const job: JobApplication = {
      ...pickAutoFields(match),
      ...built,
      activityLog: appendLog(match, {
        source: 'csv',
        event: statusChanged ? 'Status changed' : 'Updated',
        summary: statusChanged ? `Status changed from ${match.status} to ${built.status} by CSV import` : 'Updated from CSV import',
        timestamp: built.updatedAt,
        ...(statusChanged ? { fromStatus: match.status, toStatus: built.status } : {}),
      }),
    };
    toSave.push(job);
    if (job.reqId) byReq.set(norm(job.reqId), job);
    byKey.set(keyOf(job), job);
    updated++;
  }
  return { toSave, added, updated, unchanged };
}
