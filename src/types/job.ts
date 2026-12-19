export type JobStatus =
  | 'To Apply'
  | 'Applied'
  | 'Assessment'
  | 'Interview'
  | 'Offer'
  | 'On Hold'
  | 'Rejected';

export const JOB_STATUSES: readonly JobStatus[] = [
  'To Apply',
  'Applied',
  'Assessment',
  'Interview',
  'Offer',
  'On Hold',
  'Rejected',
] as const;

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  reqId?: string;
  location: string;
  score: number; // 1.0 to 5.0 match score
  status: JobStatus;
  url?: string;
  notes?: string;
  updatedAt: string; // ISO timestamp
}

/** Fields a user can edit; id and updatedAt are managed by the app. */
export type JobInput = Omit<JobApplication, 'id' | 'updatedAt'>;

export function isJobStatus(value: unknown): value is JobStatus {
  return typeof value === 'string' && (JOB_STATUSES as readonly string[]).includes(value);
}
