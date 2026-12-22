import type { JobApplication } from '@/types/job';

/**
 * Applies one edit on top of the newest saved record. `base` is what the editor started from:
 * only fields that differ between `base` and `edited` are written, and activity entries from both
 * sides are kept. A tab left open overnight therefore cannot erase the morning's email updates.
 */
export function mergeJobEdit(base: JobApplication, edited: JobApplication, saved: JobApplication | null): JobApplication {
  if (!saved) return edited;
  const from = base as unknown as Record<string, unknown>;
  const to = edited as unknown as Record<string, unknown>;
  const changes: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key !== 'activityLog' && from[key] !== to[key]) changes[key] = to[key];
  }
  const known = new Set([...(base.activityLog ?? []), ...(saved.activityLog ?? [])].map((e) => e.id));
  const added = (edited.activityLog ?? []).filter((e) => !known.has(e.id));
  const log = [...(saved.activityLog ?? []), ...added];
  return { ...saved, ...changes, updatedAt: edited.updatedAt, activityLog: log.length ? log : undefined };
}
