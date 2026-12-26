import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  runTransaction,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { JobApplication, JobInput, PendingSuggestion } from '@/types/job';
import { normalizeDay, normalizeWhen } from './dates';
import { newId } from './ids';
import { mergeJobEdit } from './mergeEdit';
import { fromUnknown, pendingFromUnknown, toFirestore } from './jobCodec';
import { createSampleJobs, refreshSamples, sampleStamp, type SampleStamp } from './mockData';

export { newId };

export interface JobEdit {
  base: JobApplication;
  job: JobApplication;
}

/** Unified CRUD contract. The UI talks only to this, never to Firestore or localStorage directly. */
export interface JobRepository {
  readonly kind: 'local' | 'firestore';
  list(): Promise<JobApplication[]>;
  /** Insert or replace a single record. */
  save(job: JobApplication): Promise<void>;
  /** Insert or replace many records at once (CSV import, sample data). */
  saveMany(jobs: JobApplication[]): Promise<void>;
  /**
   * Saves edits to existing records. Only what changed since `base` is written, on top of the
   * newest saved version, so a sync that ran meanwhile is not overwritten. Returns what was saved.
   */
  update(edits: JobEdit[]): Promise<JobApplication[]>;
  remove(id: string): Promise<void>;
  /** Auto-Track emails that matched no job, waiting for review. */
  listPending(): Promise<PendingSuggestion[]>;
  savePending(items: PendingSuggestion[]): Promise<void>;
  removePending(id: string): Promise<void>;
  removePendingMany(ids: string[]): Promise<void>;
}

export const LOCAL_STORAGE_KEY = 'jobflow:jobs:v1';
export const LOCAL_PENDING_KEY = 'jobflow:pending:v1';
const LOCAL_SAMPLES_KEY = 'jobflow:samples:v1';

export function buildJob(input: JobInput, id: string = newId()): JobApplication {
  return { ...normalizeInput(input), id, updatedAt: new Date().toISOString() };
}

/** A 1–5 score with one decimal, or null when missing or not a number. */
export function normalizeScore(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null;
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  if (!Number.isFinite(n)) return null;
  return Math.min(5, Math.max(1, Math.round(n * 10) / 10));
}

/** Trims strings, drops empty optional fields and clamps the score to 1–5 with one decimal (null stays unscored). */
export function normalizeInput(input: JobInput): JobInput {
  const opt = (v?: string) => {
    const t = v?.trim();
    return t ? t : undefined;
  };
  const score = normalizeScore(input.score);
  const result: JobInput = {
    company: input.company.trim(),
    role: input.role.trim(),
    location: input.location.trim(),
    score,
    status: input.status,
  };
  const reqId = opt(input.reqId);
  const url = opt(input.url);
  const notes = opt(input.notes);
  if (reqId) result.reqId = reqId;
  if (url) result.url = url;
  if (notes) result.notes = notes;
  const appliedAt = normalizeDay(input.appliedAt);
  const interviewAt = normalizeWhen(input.interviewAt);
  const category = opt(input.category);
  if (appliedAt) result.appliedAt = appliedAt;
  if (interviewAt) result.interviewAt = interviewAt;
  if (category) result.category = category;
  return result;
}

// ---------------------------------------------------------------------------
// localStorage implementation (demo / fallback mode)
// ---------------------------------------------------------------------------

/** Storage is resolved on use, so creating the repository is safe during server rendering. */
export function createLocalRepository(storageOverride?: Storage): JobRepository {
  const storage = {
    getItem: (k: string) => (storageOverride ?? window.localStorage).getItem(k),
    setItem: (k: string, v: string) => (storageOverride ?? window.localStorage).setItem(k, v),
  };
  const readPending = (): PendingSuggestion[] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(LOCAL_PENDING_KEY) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item) => (item && typeof item === 'object' ? pendingFromUnknown(String((item as { id?: unknown }).id), item as Record<string, unknown>) : null))
        .filter((p): p is PendingSuggestion => p !== null);
    } catch {
      return [];
    }
  };
  const writePending = (items: PendingSuggestion[]) => storage.setItem(LOCAL_PENDING_KEY, JSON.stringify(items));
  const readStamp = (): SampleStamp | null => {
    try {
      const s = JSON.parse(storage.getItem(LOCAL_SAMPLES_KEY) ?? 'null') as SampleStamp | null;
      return s && typeof s.seededAt === 'string' ? s : null;
    } catch {
      return null;
    }
  };
  const read = (): JobApplication[] => {
    const raw = storage.getItem(LOCAL_STORAGE_KEY);
    if (raw === null) {
      // First visit: seed realistic demo data so the app is useful immediately.
      const now = new Date();
      const seeded = createSampleJobs(now.getTime());
      storage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(seeded));
      storage.setItem(LOCAL_SAMPLES_KEY, JSON.stringify(sampleStamp(now)));
      return seeded;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const jobs = parsed
        .map((item) => (item && typeof item === 'object' ? fromUnknown(String((item as { id?: unknown }).id), item as Record<string, unknown>) : null))
        .filter((j): j is JobApplication => j !== null);
      const now = new Date();
      const refreshed = refreshSamples(jobs, readStamp(), now);
      if (!refreshed) return jobs;
      write(refreshed);
      storage.setItem(LOCAL_SAMPLES_KEY, JSON.stringify(sampleStamp(now)));
      return refreshed;
    } catch {
      return [];
    }
  };
  const write = (jobs: JobApplication[]) => storage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(jobs));

  return {
    kind: 'local',
    async list() {
      return read();
    },
    async save(job) {
      const jobs = read();
      const idx = jobs.findIndex((j) => j.id === job.id);
      if (idx >= 0) jobs[idx] = job;
      else jobs.push(job);
      write(jobs);
    },
    async saveMany(incoming) {
      const byId = new Map(read().map((j) => [j.id, j]));
      for (const job of incoming) byId.set(job.id, job);
      write([...byId.values()]);
    },
    async update(edits) {
      const byId = new Map(read().map((j) => [j.id, j]));
      const saved = edits.map(({ base, job }) => mergeJobEdit(base, job, byId.get(job.id) ?? null));
      for (const job of saved) byId.set(job.id, job);
      write([...byId.values()]);
      return saved;
    },
    async remove(id) {
      write(read().filter((j) => j.id !== id));
    },
    async listPending() {
      return readPending();
    },
    async savePending(items) {
      const byId = new Map(readPending().map((p) => [p.id, p]));
      for (const p of items) byId.set(p.id, p);
      writePending([...byId.values()]);
    },
    async removePending(id) {
      writePending(readPending().filter((p) => p.id !== id));
    },
    async removePendingMany(ids) {
      const drop = new Set(ids);
      writePending(readPending().filter((p) => !drop.has(p.id)));
    },
  };
}

// ---------------------------------------------------------------------------
// Firestore implementation: users/{uid}/jobs/{jobId}
// ---------------------------------------------------------------------------

const BATCH_LIMIT = 450; // Firestore allows 500 writes per batch

export function createFirestoreRepository(db: Firestore, uid: string): JobRepository {
  const jobsCol = collection(db, 'users', uid, 'jobs');
  const pendingCol = collection(db, 'users', uid, 'pending');

  return {
    kind: 'firestore',
    async list() {
      const snap = await getDocs(jobsCol);
      return snap.docs
        .map((d) => fromUnknown(d.id, d.data()))
        .filter((j): j is JobApplication => j !== null);
    },
    async save(job) {
      await setDoc(doc(jobsCol, job.id), toFirestore(job));
    },
    async saveMany(jobs) {
      for (let i = 0; i < jobs.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        for (const job of jobs.slice(i, i + BATCH_LIMIT)) batch.set(doc(jobsCol, job.id), toFirestore(job));
        await batch.commit();
      }
    },
    async update(edits) {
      return runTransaction(db, async (tx) => {
        const snaps = await Promise.all(edits.map(({ job }) => tx.get(doc(jobsCol, job.id))));
        const saved = edits.map(({ base, job }, i) => mergeJobEdit(base, job, snaps[i].exists() ? fromUnknown(job.id, snaps[i].data()) : null));
        for (const job of saved) tx.set(doc(jobsCol, job.id), toFirestore(job));
        return saved;
      });
    },
    async remove(id) {
      await deleteDoc(doc(jobsCol, id));
    },
    async listPending() {
      const snap = await getDocs(pendingCol);
      return snap.docs.map((d) => pendingFromUnknown(d.id, d.data())).filter((p): p is PendingSuggestion => p !== null);
    },
    async savePending(items) {
      for (let i = 0; i < items.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        for (const p of items.slice(i, i + BATCH_LIMIT)) batch.set(doc(pendingCol, p.id), toFirestore(p));
        await batch.commit();
      }
    },
    async removePending(id) {
      await deleteDoc(doc(pendingCol, id));
    },
    async removePendingMany(ids) {
      for (let i = 0; i < ids.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        for (const id of ids.slice(i, i + BATCH_LIMIT)) batch.delete(doc(pendingCol, id));
        await batch.commit();
      }
    },
  };
}
