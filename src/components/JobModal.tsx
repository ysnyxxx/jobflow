'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { JOB_STATUSES, isJobStatus, type JobApplication, type JobInput, type JobStatus } from '@/types/job';
import { btnPrimary, btnSecondary, inputCls } from './ui';
import { useJobs } from './Providers';

type FormValues = {
  company: string;
  role: string;
  location: string;
  score: string;
  status: JobStatus | '';
  reqId: string;
  url: string;
  notes: string;
  appliedAt: string;
  interviewDate: string;
  interviewTime: string;
};
type Errors = Partial<Record<keyof FormValues, string>>;

function toValues(job?: Partial<JobApplication>): FormValues {
  return {
    company: job?.company ?? '',
    role: job?.role ?? '',
    location: job?.location ?? '',
    score: job?.score !== undefined && job.score !== null ? String(job.score) : '',
    status: job?.status ?? 'To Apply',
    reqId: job?.reqId ?? '',
    url: job?.url ?? '',
    notes: job?.notes ?? '',
    appliedAt: job?.appliedAt ?? '',
    interviewDate: job?.interviewAt?.slice(0, 10) ?? '',
    interviewTime: job?.interviewAt?.slice(11) ?? '',
  };
}

export function validate(v: FormValues): Errors {
  const e: Errors = {};
  if (!v.company.trim()) e.company = 'Company is required.';
  if (!v.role.trim()) e.role = 'Role is required.';
  if (!v.location.trim()) e.location = 'Location is required.';
  const score = Number(v.score);
  if (v.score.trim() !== '') {
    if (!Number.isFinite(score)) e.score = 'Score must be a number.';
    else if (score < 1 || score > 5) e.score = 'Score must be between 1 and 5.';
  }
  if (!isJobStatus(v.status)) e.status = 'Choose a status.';
  if (v.interviewTime && !v.interviewDate) e.interviewDate = 'Add the interview date.';
  if (v.url.trim()) {
    try {
      const u = new URL(v.url.trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
    } catch {
      e.url = 'Enter a full link starting with http:// or https://';
    }
  }
  return e;
}

interface JobFormProps {
  initial?: JobApplication;
  submitLabel: string;
  onSubmit: (input: JobInput) => Promise<boolean>;
  onCancel?: () => void;
  /** Show Req ID / URL / Notes. The modal shows them too; the detail page gives notes more room. */
  notesRows?: number;
}

/** Shared add/edit form with inline validation, used by the modal and the detail page. */
export function JobForm({ initial, submitLabel, onSubmit, onCancel, notesRows = 3 }: JobFormProps) {
  const [values, setValues] = useState<FormValues>(() => toValues(initial));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const uid = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const found = validate(values);
    setErrors(found);
    const firstBad = (Object.keys(found) as (keyof FormValues)[])[0];
    if (firstBad) {
      formRef.current?.querySelector<HTMLElement>(`[name="${firstBad}"]`)?.focus();
      return;
    }
    setSaving(true);
    const ok = await onSubmit({
      company: values.company,
      role: values.role,
      location: values.location,
      score: values.score.trim() ? Number(values.score) : null,
      status: values.status as JobStatus,
      reqId: values.reqId,
      url: values.url,
      notes: values.notes,
      appliedAt: values.appliedAt,
      interviewAt: values.interviewDate && `${values.interviewDate}${values.interviewTime ? `T${values.interviewTime}` : ''}`,
      category: initial?.category,
    });
    setSaving(false);
    if (!ok) return;
  };

  const field = (key: keyof FormValues) => ({
    id: `${uid}-${key}`,
    name: key,
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${uid}-${key}-err` : undefined,
  });
  const label = (key: keyof FormValues, text: string, required = false) => (
    <label htmlFor={`${uid}-${key}`} className="mb-1.5 block text-sm font-medium text-fg">
      {text}
      {required && (
        <span className="text-danger" aria-hidden>
          {' '}*
        </span>
      )}
    </label>
  );
  const err = (key: keyof FormValues) =>
    errors[key] ? (
      <p id={`${uid}-${key}-err`} role="alert" className="mt-1 text-xs text-danger">
        {errors[key]}
      </p>
    ) : null;

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          {label('company', 'Company', true)}
          <input {...field('company')} className={inputCls} value={values.company} onChange={(e) => set('company', e.target.value)} placeholder="e.g. Aurora Cloud" autoComplete="off" />
          {err('company')}
        </div>
        <div>
          {label('role', 'Role', true)}
          <input {...field('role')} className={inputCls} value={values.role} onChange={(e) => set('role', e.target.value)} placeholder="e.g. Graduate Software Engineer" autoComplete="off" />
          {err('role')}
        </div>
        <div>
          {label('location', 'Location', true)}
          <input {...field('location')} className={inputCls} value={values.location} onChange={(e) => set('location', e.target.value)} placeholder="e.g. Singapore (Hybrid)" />
          {err('location')}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            {label('score', 'Score (1–5)', false)}
            <input {...field('score')} type="number" inputMode="decimal" min={1} max={5} step={0.1} placeholder="Unscored" className={inputCls} value={values.score} onChange={(e) => set('score', e.target.value)} />
            {err('score')}
          </div>
          <div>
            {label('status', 'Status', true)}
            <select {...field('status')} className={inputCls} value={values.status} onChange={(e) => set('status', e.target.value as JobStatus)}>
              {JOB_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {err('status')}
          </div>
        </div>
        <div>
          {label('reqId', 'Req ID')}
          <input {...field('reqId')} className={inputCls} value={values.reqId} onChange={(e) => set('reqId', e.target.value)} placeholder="Optional" />
        </div>
        <div>
          {label('url', 'Job link')}
          <input {...field('url')} type="url" className={inputCls} value={values.url} onChange={(e) => set('url', e.target.value)} placeholder="https://…" />
          {err('url')}
        </div>
        <div>
          {label('appliedAt', 'Applied on')}
          <input {...field('appliedAt')} type="date" className={inputCls} value={values.appliedAt} onChange={(e) => set('appliedAt', e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            {label('interviewDate', 'Interview date')}
            <input {...field('interviewDate')} type="date" className={inputCls} value={values.interviewDate} onChange={(e) => set('interviewDate', e.target.value)} />
            {err('interviewDate')}
          </div>
          <div>
            {label('interviewTime', 'Interview time')}
            <input {...field('interviewTime')} type="time" className={inputCls} value={values.interviewTime} onChange={(e) => set('interviewTime', e.target.value)} />
          </div>
        </div>
      </div>
      <div>
        {label('notes', 'Notes')}
        <textarea {...field('notes')} rows={notesRows} className={inputCls} value={values.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Interview prep, contacts, follow-ups…" />
      </div>
      {initial?.sheetStatus && (
        <p className="text-xs text-muted">
          This job is in your Google Sheet. Change its score, location, link, Req ID and application date there: the next sync replaces them here. Your status and notes are kept.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        {onCancel && (
          <button type="button" className={btnSecondary} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className={btnPrimary} disabled={saving}>
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

interface JobModalProps {
  open: boolean;
  onClose: () => void;
  /** When set the modal edits this job; otherwise it adds a new one. */
  job?: JobApplication | null;
}

/**
 * Add / edit dialog built on the native <dialog> element: focus is trapped,
 * Escape closes it and the page behind is inert, with no extra library.
 */
export default function JobModal({ open, onClose, job }: JobModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const { addJob, updateJob } = useJobs();
  const titleId = useId();

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  const isEdit = Boolean(job);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on backdrop
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50"
    >
      {open && (
        <div className="p-4 sm:p-6">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <h2 id={titleId} className="font-display text-xl font-semibold tracking-tight">
                {isEdit ? 'Edit application' : 'Add job application'}
              </h2>
              <p className="text-sm text-subtle">Fields marked * are required.</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close dialog" className="rounded-lg p-1.5 text-subtle hover:bg-surface-2 hover:text-fg focus-ring">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <JobForm
            key={job?.id ?? 'new'}
            initial={job ?? undefined}
            submitLabel={isEdit ? 'Save changes' : 'Add application'}
            onCancel={onClose}
            onSubmit={async (input) => {
              const ok = job ? await updateJob(job.id, input) : Boolean(await addJob(input));
              if (ok) onClose();
              return ok;
            }}
          />
        </div>
      )}
    </dialog>
  );
}
