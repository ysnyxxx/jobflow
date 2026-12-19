import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { isJobStatus, type JobApplication, type JobInput } from '@/types/job';
import { createSampleJobs } from './mockData';

/** Unified CRUD contract. The UI talks only to this, never to Firestore or localStorage directly. */
export interface JobRepository {
  readonly kind: 'local' | 'firestore';
  list(): Promise<JobApplication[]>;
  /** Insert or replace a single record. */
  save(job: JobApplication): Promise<void>;
  /** Insert or replace many records at once (CSV import, sample data). */
  saveMany(jobs: JobApplication[]): Promise<void>;
  remove(id: string): Promise<void>;
}

export const LOCAL_STORAGE_KEY = 'jobflow:jobs:v1';

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildJob(input: JobInput, id: string = newId()): JobApplication {
  return { ...normalizeInput(input), id, updatedAt: new Date().toISOString() };
}

/** Trims strings, drops empty optional fields and clamps the score to 1–5 with one decimal. */
export function normalizeInput(input: JobInput): JobInput {
  const opt = (v?: string) => {
    const t = v?.trim();
    return t ? t : undefined;
  };
  const score = Math.min(5, Math.max(1, Math.round(Number(input.score) * 10) / 10 || 1));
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
  return result;
}

/** Firestore rejects `undefined` values, so strip them before writing. */
function toFirestore(job: JobApplication): Record<string, unknown> {
  return Object.fromEntries(Object.entries(job).filter(([, v]) => v !== undefined));
}

function fromUnknown(id: string, data: Record<string, unknown>): JobApplication | null {
  if (typeof data.company !== 'string' || typeof data.role !== 'string' || !isJobStatus(data.status)) return null;
  return {
    id,
    company: data.company,
    role: data.role,
    location: typeof data.location === 'string' ? data.location : '',
    score: typeof data.score === 'number' ? data.score : 3,
    status: data.status,
    reqId: typeof data.reqId === 'string' ? data.reqId : undefined,
    url: typeof data.url === 'string' ? data.url : undefined,
    notes: typeof data.notes === 'string' ? data.notes : undefined,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date(0).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// localStorage implementation (demo / fallback mode)
// ---------------------------------------------------------------------------

/** Storage is resolved on use, so creating the repository is safe during server rendering. */
export function createLocalRepository(storageOverride?: Storage): JobRepository {
  const storage = { getItem: (k: string) => (storageOverride ?? window.localStorage).getItem(k), setItem: (k: string, v: string) => (storageOverride ?? window.localStorage).setItem(k, v) };
  const read = (): JobApplication[] => {
    const raw = storage.getItem(LOCAL_STORAGE_KEY);
    if (raw === null) {
      // First visit: seed realistic demo data so the app is useful immediately.
      const seeded = createSampleJobs();
      storage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item) => (item && typeof item === 'object' ? fromUnknown(String((item as { id?: unknown }).id), item as Record<string, unknown>) : null))
        .filter((j): j is JobApplication => j !== null);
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
    async remove(id) {
      write(read().filter((j) => j.id !== id));
    },
  };
}

// ---------------------------------------------------------------------------
// Firestore implementation: users/{uid}/jobs/{jobId}
// ---------------------------------------------------------------------------

const BATCH_LIMIT = 450; // Firestore allows 500 writes per batch

export function createFirestoreRepository(db: Firestore, uid: string): JobRepository {
  const jobsCol = collection(db, 'users', uid, 'jobs');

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
    async remove(id) {
      await deleteDoc(doc(jobsCol, id));
    },
  };
}
