import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  isEmailEvent,
  isJobStatus,
  type ActivityLogEntry,
  type JobApplication,
  type JobInput,
  type ParsedEmail,
  type PendingSuggestion,
} from '@/types/job';
import { newId } from './ids';
import { createSampleJobs } from './mockData';

export { newId };

/** Unified CRUD contract. The UI talks only to this, never to Firestore or localStorage directly. */
export interface JobRepository {
  readonly kind: 'local' | 'firestore';
  list(): Promise<JobApplication[]>;
  /** Insert or replace a single record. */
  save(job: JobApplication): Promise<void>;
  /** Insert or replace many records at once (CSV import, sample data). */
  saveMany(jobs: JobApplication[]): Promise<void>;
  remove(id: string): Promise<void>;
  /** Auto-Track emails that matched no job, waiting for review. */
  listPending(): Promise<PendingSuggestion[]>;
  savePending(items: PendingSuggestion[]): Promise<void>;
  removePending(id: string): Promise<void>;
}

export const LOCAL_STORAGE_KEY = 'jobflow:jobs:v1';
export const LOCAL_PENDING_KEY = 'jobflow:pending:v1';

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

/** Firestore rejects `undefined` values at any depth, so strip them before writing. */
function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, stripUndefined(v)]),
    );
  }
  return value;
}

function toFirestore(value: object): Record<string, unknown> {
  return stripUndefined(value) as Record<string, unknown>;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

function logFromUnknown(value: unknown): ActivityLogEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries = value.flatMap((e): ActivityLogEntry[] => {
    if (!e || typeof e !== 'object') return [];
    const r = e as Record<string, unknown>;
    const source = r.source === 'manual' || r.source === 'email_ai' || r.source === 'csv' ? r.source : null;
    if (!source || typeof r.summary !== 'string' || typeof r.timestamp !== 'string') return [];
    return [
      {
        id: str(r.id) ?? newId(),
        source,
        event: str(r.event) ?? 'Update',
        summary: r.summary,
        timestamp: r.timestamp,
        emailSubject: str(r.emailSubject),
        emailId: str(r.emailId),
        fromStatus: isJobStatus(r.fromStatus) ? r.fromStatus : undefined,
        toStatus: isJobStatus(r.toStatus) ? r.toStatus : undefined,
      },
    ];
  });
  return entries.length ? entries : undefined;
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
    lastEventSummary: str(data.lastEventSummary),
    actionRequired: str(data.actionRequired),
    actionDeadline: str(data.actionDeadline),
    lastAutoUpdatedAt: str(data.lastAutoUpdatedAt),
    activityLog: logFromUnknown(data.activityLog),
  };
}

const nullableStr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function pendingFromUnknown(id: string, data: Record<string, unknown>): PendingSuggestion | null {
  const email = data.email as Record<string, unknown> | undefined;
  const parsed = data.parsed as Record<string, unknown> | undefined;
  if (!email || !parsed || typeof data.emailId !== 'string') return null;
  const p: ParsedEmail = {
    isJobRelated: parsed.isJobRelated !== false,
    company: nullableStr(parsed.company),
    role: nullableStr(parsed.role),
    reqId: nullableStr(parsed.reqId),
    event: isEmailEvent(parsed.event) ? parsed.event : null,
    actionRequired: nullableStr(parsed.actionRequired),
    actionDeadline: nullableStr(parsed.actionDeadline),
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
  };
  return {
    id,
    emailId: data.emailId,
    email: { subject: String(email.subject ?? ''), from: String(email.from ?? '') },
    parsed: p,
    parser: data.parser === 'gemini' ? 'gemini' : 'rules',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date(0).toISOString(),
  };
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
  };
}
