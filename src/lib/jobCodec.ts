import {
  isEmailEvent,
  isJobStatus,
  type ActivityLogEntry,
  type JobApplication,
  type ParsedEmail,
  type PendingSuggestion,
} from '@/types/job';
import { actionItemFromUnknown } from './emailLinks';
import { interviewEventFromUnknown } from './interview';
import { newId } from './ids';

/*
 * Converts stored documents (Firestore, either SDK, or localStorage JSON) to typed records and
 * back. No SDK imports, so both the browser and the server use it.
 */

/** Firestore rejects `undefined` values at any depth, so strip them before writing. */
export function stripUndefined(value: unknown): unknown {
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

export function toFirestore(value: object): Record<string, unknown> {
  return stripUndefined(value) as Record<string, unknown>;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

function beforeFromUnknown(value: unknown): ActivityLogEntry['before'] {
  if (!value || typeof value !== 'object') return undefined;
  const b = value as Record<string, unknown>;
  return {
    lastEventSummary: str(b.lastEventSummary),
    actionRequired: str(b.actionRequired),
    actionDeadline: str(b.actionDeadline),
    actionItem: actionItemFromUnknown(b.actionItem),
    lastAutoUpdatedAt: str(b.lastAutoUpdatedAt),
    interviewAt: str(b.interviewAt),
    interviewEvent: interviewEventFromUnknown(b.interviewEvent),
  };
}

function logFromUnknown(value: unknown): ActivityLogEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries = value.flatMap((e): ActivityLogEntry[] => {
    if (!e || typeof e !== 'object') return [];
    const r = e as Record<string, unknown>;
    const source = r.source === 'manual' || r.source === 'email_ai' || r.source === 'csv' || r.source === 'sheet' ? r.source : null;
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
        emailDate: str(r.emailDate),
        fromStatus: isJobStatus(r.fromStatus) ? r.fromStatus : undefined,
        toStatus: isJobStatus(r.toStatus) ? r.toStatus : undefined,
        emailDomain: str(r.emailDomain),
        before: beforeFromUnknown(r.before),
        undo: r.undo === true ? true : undefined,
      },
    ];
  });
  return entries.length ? entries : undefined;
}

export function fromUnknown(id: string, data: Record<string, unknown>): JobApplication | null {
  if (typeof data.company !== 'string' || typeof data.role !== 'string' || !isJobStatus(data.status)) return null;
  return {
    id,
    company: data.company,
    role: data.role,
    location: typeof data.location === 'string' ? data.location : '',
    score: typeof data.score === 'number' && Number.isFinite(data.score) ? data.score : null,
    status: data.status,
    reqId: typeof data.reqId === 'string' ? data.reqId : undefined,
    url: typeof data.url === 'string' ? data.url : undefined,
    notes: typeof data.notes === 'string' ? data.notes : undefined,
    appliedAt: str(data.appliedAt),
    interviewAt: str(data.interviewAt),
    category: str(data.category),
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date(0).toISOString(),
    lastEventSummary: str(data.lastEventSummary),
    actionRequired: str(data.actionRequired),
    actionDeadline: str(data.actionDeadline),
    actionItem: actionItemFromUnknown(data.actionItem),
    interviewEvent: interviewEventFromUnknown(data.interviewEvent),
    lastAutoUpdatedAt: str(data.lastAutoUpdatedAt),
    activityLog: logFromUnknown(data.activityLog),
    sheetNotes: str(data.sheetNotes),
    sheetStatus: isJobStatus(data.sheetStatus) ? data.sheetStatus : undefined,
    followedUpAt: str(data.followedUpAt),
  };
}

const nullableStr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function pendingFromUnknown(id: string, data: Record<string, unknown>): PendingSuggestion | null {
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
    interviewAt: nullableStr(parsed.interviewAt),
    actionItem: actionItemFromUnknown(parsed.actionItem) ?? null,
    interviewEvent: interviewEventFromUnknown(parsed.interviewEvent) ?? null,
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
  };
  return {
    id,
    emailId: data.emailId,
    email: { subject: String(email.subject ?? ''), from: String(email.from ?? ''), receivedAt: str(email.receivedAt) },
    parsed: p,
    parser: data.parser === 'gemini' ? 'gemini' : 'rules',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date(0).toISOString(),
  };
}
