'use client';

import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from 'firebase/auth';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getFirebase, isFirebaseConfigured } from '@/lib/firebase';
import { buildJob, createFirestoreRepository, createLocalRepository, type JobRepository } from '@/lib/jobService';
import {
  appendLog,
  applyParsedEmail,
  autoFieldsFromSuggestion,
  jobInputFromSuggestion,
  pickAutoFields,
  planBatchAdd,
  runAutoTrack,
  type AutoTrackResult,
  type ParsedEmailItem,
} from '@/lib/autoTrackService';
import { dayOf } from '@/lib/dates';
import { mergeImportedJobs, type MergeResult } from '@/lib/csv';
import { createSampleJobs } from '@/lib/mockData';
import { calendarApi, type CalendarStatusResponse } from '@/lib/calendarClient';
import { interviewFor } from '@/lib/interview';
import { undoStatusChange } from '@/lib/undoStatus';
import type { JobApplication, JobInput, JobStatus, PendingSuggestion } from '@/types/job';
import { ToastProvider, useToast } from './Toast';

const DEMO_FLAG_KEY = 'jobflow:demo-mode';

/** A job that just became Applied was applied to today, unless a date is known. */
function stampApplied(job: JobApplication, previous?: JobStatus): JobApplication {
  if (job.appliedAt || job.status !== 'Applied' || (previous && previous !== 'To Apply')) return job;
  return { ...job, appliedAt: dayOf(new Date()) ?? undefined };
}

export type SessionState = 'loading' | 'signed-out' | 'ready';

/** Turns a Firebase Auth error code into a message that says what to fix. */
function signInErrorMessage(code: string | undefined): string {
  switch (code) {
    case 'auth/unauthorized-domain':
      return `Sign-in failed: ${window.location.hostname} is not an authorized domain. Add it in Firebase → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return 'Sign-in failed: Google sign-in is turned off. Enable it in Firebase → Authentication → Sign-in method.';
    case 'auth/popup-blocked':
      return 'Sign-in failed: the browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Sign-in failed: network error. Check your connection and try again.';
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
      return 'Sign-in failed: the Firebase API key is invalid. Check NEXT_PUBLIC_FIREBASE_API_KEY.';
    default:
      return `Sign-in failed${code ? ` (${code})` : ''}. Check your Firebase Authentication settings.`;
  }
}

export interface SessionUser {
  name: string;
  email: string | null;
  photoURL: string | null;
}

interface JobsContextValue {
  /** 'signed-out' only happens when Firebase is configured and the user has not chosen demo mode. */
  state: SessionState;
  mode: 'local' | 'firestore';
  firebaseEnabled: boolean;
  user: SessionUser | null;
  jobs: JobApplication[];
  loadError: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  enterDemo: () => void;
  reload: () => Promise<void>;
  /** Re-reads jobs and pending items without showing loading skeletons (after a server-side sync). */
  refresh: () => Promise<void>;
  addJob: (input: JobInput) => Promise<JobApplication | null>;
  updateJob: (id: string, input: JobInput) => Promise<boolean>;
  setStatus: (id: string, status: JobStatus) => Promise<boolean>;
  /** Reverts the job's latest status change, whoever made it. */
  undoStatus: (id: string) => Promise<boolean>;
  deleteJob: (id: string) => Promise<boolean>;
  importJobs: (rows: JobInput[]) => Promise<MergeResult | null>;
  loadSampleData: () => Promise<void>;
  /** Auto-Track */
  pending: PendingSuggestion[];
  /** Firebase ID token for API calls; null in demo mode. */
  getIdToken: () => Promise<string | null>;
  applyAutoTrack: (items: ParsedEmailItem[]) => Promise<AutoTrackResult | null>;
  addPendingAsJob: (pendingId: string) => Promise<JobApplication | null>;
  linkPendingToJob: (pendingId: string, jobId: string) => Promise<boolean>;
  dismissPending: (pendingId: string) => Promise<boolean>;
  /** Batch: adds suggestions as jobs, skipping duplicates (they stay in Pending review). */
  addPendingAsJobs: (pendingIds: string[]) => Promise<{ added: number; skipped: number } | null>;
  dismissPendingMany: (pendingIds: string[]) => Promise<number | null>;
  clearAction: (jobId: string) => Promise<boolean>;
  /** Records that the user sent a follow-up today, which restarts the reminder. */
  markFollowedUp: (jobId: string) => Promise<boolean>;
  /** Google Calendar access; null until loaded, and in demo mode. */
  calendar: CalendarStatusResponse | null;
  loadCalendar: () => Promise<void>;
  /** Leaves the page for Google's consent screen. */
  connectCalendar: () => Promise<void>;
  disconnectCalendar: () => Promise<void>;
  /** Adds or updates a job's interview in Google Calendar, or removes it. */
  syncCalendar: (jobId: string, action: 'save' | 'remove') => Promise<boolean>;
}

const JobsContext = createContext<JobsContextValue | null>(null);

function JobsProvider({ children }: { children: ReactNode }) {
  const { notify } = useToast();
  const [state, setState] = useState<SessionState>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  // Without Firebase the local repository is known up front; with Firebase we wait for the auth state.
  const [repo, setRepo] = useState<JobRepository | null>(() => (isFirebaseConfigured ? null : createLocalRepository()));
  const [jobs, setJobs] = useState<JobApplication[]>([]);
  const [pending, setPending] = useState<PendingSuggestion[]>([]);
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const jobsRef = useRef(jobs);
  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  // Pick the repository: Firestore for a signed-in user, otherwise localStorage.
  useEffect(() => {
    const fb = getFirebase();
    if (!fb) return;
    return onAuthStateChanged(fb.auth, (u) => {
      setState('loading');
      if (u) {
        window.localStorage.removeItem(DEMO_FLAG_KEY);
        setUser({ name: u.displayName ?? u.email ?? 'Signed in', email: u.email, photoURL: u.photoURL });
        setRepo(createFirestoreRepository(fb.db, u.uid));
      } else {
        setUser(null);
        if (window.localStorage.getItem(DEMO_FLAG_KEY) === '1') {
          setRepo(createLocalRepository());
        } else {
          setRepo(null);
          setJobs([]);
          setPending([]);
          setState('signed-out');
        }
      }
    });
  }, []);

  /** Pending suggestions are optional: if they cannot load (e.g. old Firestore rules), the app still works. */
  const listPending = useCallback(async (r: JobRepository) => {
    try {
      return await r.listPending();
    } catch (err) {
      console.warn('Could not load pending Auto-Track suggestions:', err);
      return [];
    }
  }, []);

  const load = useCallback(async (r: JobRepository) => {
    try {
      const [list, queued] = await Promise.all([r.list(), listPending(r)]);
      setJobs(list);
      setPending(queued);
      setLoadError(null);
    } catch (err) {
      console.error(err);
      setLoadError(err instanceof Error ? err.message : 'Could not load applications.');
    }
    setState('ready');
  }, [listPending]);

  // Load whenever the active repository changes.
  useEffect(() => {
    if (!repo) return;
    let cancelled = false;
    Promise.all([repo.list(), listPending(repo)]).then(
      ([list, queued]) => {
        if (cancelled) return;
        setJobs(list);
        setPending(queued);
        setLoadError(null);
        setState('ready');
      },
      (err: unknown) => {
        if (cancelled) return;
        console.error(err);
        setLoadError(err instanceof Error ? err.message : 'Could not load applications.');
        setState('ready');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [repo, listPending]);

  const reload = useCallback(async () => {
    if (!repo) return;
    setState('loading');
    await load(repo);
  }, [repo, load]);

  const refresh = useCallback(async () => {
    if (repo) await load(repo);
  }, [repo, load]);

  const signIn = useCallback(async () => {
    const fb = getFirebase();
    if (!fb) return;
    try {
      await signInWithPopup(fb.auth, new GoogleAuthProvider());
      notify('Signed in. Your applications sync to the cloud.');
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        console.error('Sign-in failed:', err);
        notify(signInErrorMessage(code), 'error');
      }
    }
  }, [notify]);

  const enterDemo = useCallback(() => {
    window.localStorage.setItem(DEMO_FLAG_KEY, '1');
    setState('loading');
    setRepo(createLocalRepository());
    notify('Demo mode: data is stored only in this browser.', 'info');
  }, [notify]);

  const signOut = useCallback(async () => {
    window.localStorage.removeItem(DEMO_FLAG_KEY);
    const fb = getFirebase();
    if (fb?.auth.currentUser) {
      await fbSignOut(fb.auth);
    } else if (fb) {
      setRepo(null);
      setJobs([]);
      setPending([]);
      setState('signed-out');
    }
  }, []);

  const getIdToken = useCallback(async () => {
    const u = getFirebase()?.auth.currentUser;
    if (!u || repo?.kind !== 'firestore') return null;
    try {
      return await u.getIdToken();
    } catch {
      return null;
    }
  }, [repo]);

  const guard = useCallback(
    async (action: () => Promise<void>, failMsg: string): Promise<boolean> => {
      if (!repo) return false;
      try {
        await action();
        return true;
      } catch (err) {
        console.error(err);
        notify(failMsg, 'error');
        return false;
      }
    },
    [repo, notify],
  );

  const mergeJobs = useCallback((changed: JobApplication[]) => {
    const byId = new Map(jobsRef.current.map((j) => [j.id, j]));
    for (const j of changed) byId.set(j.id, j);
    const next = [...byId.values()];
    jobsRef.current = next;
    setJobs(next);
  }, []);

  const addJob = useCallback(
    async (input: JobInput) => {
      const built = stampApplied(buildJob(input));
      const job: JobApplication = {
        ...built,
        activityLog: appendLog({}, { source: 'manual', event: 'Created', summary: `Added as ${built.status}`, timestamp: built.updatedAt }),
      };
      const ok = await guard(async () => {
        await repo!.save(job);
        setJobs((js) => [...js, job]);
      }, 'Could not save the application.');
      if (ok) notify(`Added ${job.role} at ${job.company}.`);
      return ok ? job : null;
    },
    [guard, notify, repo],
  );

  const updateJob = useCallback(
    async (id: string, input: JobInput) => {
      const current = jobsRef.current.find((j) => j.id === id);
      const typed = buildJob(input, id);
      const statusChanged = current !== undefined && current.status !== typed.status;
      const built = statusChanged ? stampApplied(typed, current.status) : typed;
      const job: JobApplication = {
        ...pickAutoFields(current),
        ...built,
        ...(statusChanged
          ? {
              activityLog: appendLog(current, {
                source: 'manual',
                event: 'Status changed',
                summary: `Status changed from ${current.status} to ${built.status}`,
                timestamp: built.updatedAt,
                fromStatus: current.status,
                toStatus: built.status,
              }),
            }
          : {}),
      };
      const ok = await guard(async () => {
        mergeJobs(await repo!.update([{ base: current ?? job, job }]));
      }, 'Could not save changes.');
      if (ok) notify('Changes saved.');
      return ok;
    },
    [guard, mergeJobs, notify, repo],
  );

  const setStatus = useCallback(
    async (id: string, status: JobStatus) => {
      const current = jobsRef.current.find((j) => j.id === id);
      if (!current || current.status === status) return false;
      const now = new Date().toISOString();
      const job: JobApplication = {
        ...stampApplied({ ...current, status }, current.status),
        updatedAt: now,
        activityLog: appendLog(current, {
          source: 'manual',
          event: 'Status changed',
          summary: `Status changed from ${current.status} to ${status}`,
          timestamp: now,
          fromStatus: current.status,
          toStatus: status,
        }),
      };
      const ok = await guard(async () => {
        mergeJobs(await repo!.update([{ base: current, job }]));
      }, 'Could not update the status.');
      if (ok) notify(`${current.company} moved to ${status}.`);
      return ok;
    },
    [guard, mergeJobs, notify, repo],
  );

  const undoStatus = useCallback(
    async (id: string) => {
      const current = jobsRef.current.find((j) => j.id === id);
      const job = current && undoStatusChange(current);
      if (!current || !job) return false;
      const ok = await guard(async () => {
        mergeJobs(await repo!.update([{ base: current, job }]));
      }, 'Could not undo the change.');
      if (ok) notify(`${current.company} moved back to ${job.status}.`);
      return ok;
    },
    [guard, mergeJobs, notify, repo],
  );

  const deleteJob = useCallback(
    async (id: string) => {
      const current = jobsRef.current.find((j) => j.id === id);
      const ok = await guard(async () => {
        await repo!.remove(id);
        setJobs((js) => js.filter((j) => j.id !== id));
      }, 'Could not delete the application.');
      if (ok) notify(current ? `Deleted ${current.role} at ${current.company}.` : 'Application deleted.');
      return ok;
    },
    [guard, notify, repo],
  );

  const importJobs = useCallback(
    async (rows: JobInput[]) => {
      const result = mergeImportedJobs(jobsRef.current, rows);
      const ok = await guard(async () => {
        const before = new Map(jobsRef.current.map((j) => [j.id, j]));
        const edits = result.toSave.flatMap((job) => (before.has(job.id) ? [{ base: before.get(job.id)!, job }] : []));
        const created = result.toSave.filter((job) => !before.has(job.id));
        const saved = edits.length ? await repo!.update(edits) : [];
        if (created.length) await repo!.saveMany(created);
        mergeJobs([...saved, ...created]);
      }, 'Import failed. Reload the page to see what was saved.');
      return ok ? result : null;
    },
    [guard, mergeJobs, repo],
  );

  const loadSampleData = useCallback(async () => {
    const samples = createSampleJobs();
    const ok = await guard(async () => {
      await repo!.saveMany(samples);
      const byId = new Map(jobsRef.current.map((j) => [j.id, j]));
      for (const j of samples) byId.set(j.id, j);
      setJobs([...byId.values()]);
    }, 'Could not load sample data.');
    if (ok) notify(`Loaded ${samples.length} sample applications.`);
  }, [guard, notify, repo]);

  const applyAutoTrack = useCallback(
    async (items: ParsedEmailItem[]) => {
      const before = new Map(jobsRef.current.map((j) => [j.id, j]));
      const result = runAutoTrack(jobsRef.current, pendingRef.current, items);
      const ok = await guard(async () => {
        const saved = result.changedJobs.length ? await repo!.update(result.changedJobs.map((job) => ({ base: before.get(job.id)!, job }))) : [];
        if (result.newPending.length) await repo!.savePending(result.newPending);
        mergeJobs(saved);
        if (result.newPending.length) setPending((ps) => [...ps, ...result.newPending]);
      }, 'Auto-Track could not save the updates.');
      return ok ? result : null;
    },
    [guard, mergeJobs, repo],
  );

  const jobFromSuggestion = useCallback((s: PendingSuggestion): JobApplication => {
    const built = buildJob(jobInputFromSuggestion(s));
    return { ...built, ...autoFieldsFromSuggestion(s, built.updatedAt) };
  }, []);

  const addPendingAsJob = useCallback(
    async (pendingId: string) => {
      const s = pendingRef.current.find((p) => p.id === pendingId);
      if (!s) return null;
      const job = jobFromSuggestion(s);
      const ok = await guard(async () => {
        await repo!.save(job);
        await repo!.removePending(pendingId);
        mergeJobs([job]);
        setPending((ps) => ps.filter((p) => p.id !== pendingId));
      }, 'Could not add the application.');
      if (ok) notify(`Added ${job.role} at ${job.company}. Fill in the location and score when you can.`);
      return ok ? job : null;
    },
    [guard, jobFromSuggestion, mergeJobs, notify, repo],
  );

  const addPendingAsJobs = useCallback(
    async (pendingIds: string[]) => {
      const ids = new Set(pendingIds);
      const selected = pendingRef.current.filter((p) => ids.has(p.id));
      if (!selected.length) return null;
      const plan = planBatchAdd(jobsRef.current, selected, jobFromSuggestion);
      const added = plan.toAdd.map((a) => a.job);
      const removed = new Set(plan.toAdd.map((a) => a.suggestion.id));
      const ok = await guard(async () => {
        // Jobs first, then pending: if the second write fails, nothing is lost (at worst a duplicate suggestion stays).
        if (added.length) await repo!.saveMany(added);
        if (removed.size) await repo!.removePendingMany([...removed]);
        mergeJobs(added);
        setPending((ps) => ps.filter((p) => !removed.has(p.id)));
      }, 'Could not add the selected applications.');
      if (!ok) return null;
      const skipped = plan.duplicates.length;
      notify(
        `Added ${added.length} job${added.length === 1 ? '' : 's'} · Skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}` +
          (skipped ? ' (still in Pending review: link or dismiss them)' : ''),
        added.length ? 'success' : 'info',
      );
      return { added: added.length, skipped };
    },
    [guard, jobFromSuggestion, mergeJobs, notify, repo],
  );

  const linkPendingToJob = useCallback(
    async (pendingId: string, jobId: string) => {
      const s = pendingRef.current.find((p) => p.id === pendingId);
      const target = jobsRef.current.find((j) => j.id === jobId);
      if (!s || !target) return false;
      const { job } = applyParsedEmail(target, s.parsed, { ...s.email, body: '', id: s.emailId });
      const ok = await guard(async () => {
        const saved = await repo!.update([{ base: target, job }]);
        await repo!.removePending(pendingId);
        mergeJobs(saved);
        setPending((ps) => ps.filter((p) => p.id !== pendingId));
      }, 'Could not link the email.');
      if (ok) notify(`Linked to ${job.role} at ${job.company}.`);
      return ok;
    },
    [guard, mergeJobs, notify, repo],
  );

  const dismissPending = useCallback(
    async (pendingId: string) => {
      const ok = await guard(async () => {
        await repo!.removePending(pendingId);
        setPending((ps) => ps.filter((p) => p.id !== pendingId));
      }, 'Could not dismiss the suggestion.');
      if (ok) notify('Suggestion dismissed.', 'info');
      return ok;
    },
    [guard, notify, repo],
  );

  const dismissPendingMany = useCallback(
    async (pendingIds: string[]) => {
      const ids = new Set(pendingIds);
      const targets = pendingRef.current.filter((p) => ids.has(p.id)).map((p) => p.id);
      if (!targets.length) return null;
      const ok = await guard(async () => {
        await repo!.removePendingMany(targets);
        const drop = new Set(targets);
        setPending((ps) => ps.filter((p) => !drop.has(p.id)));
      }, 'Could not dismiss the selected suggestions.');
      if (ok) notify(`Dismissed ${targets.length} suggestion${targets.length === 1 ? '' : 's'}.`, 'info');
      return ok ? targets.length : null;
    },
    [guard, notify, repo],
  );

  const clearAction = useCallback(
    async (jobId: string) => {
      const current = jobsRef.current.find((j) => j.id === jobId);
      if (!current || !(current.actionRequired || current.actionItem)) return false;
      const now = new Date().toISOString();
      const job: JobApplication = {
        ...current,
        actionRequired: undefined,
        actionDeadline: undefined,
        actionItem: undefined,
        updatedAt: now,
        activityLog: appendLog(current, { source: 'manual', event: 'Action done', summary: `Marked done: ${current.actionRequired ?? current.actionItem?.summary ?? 'email request'}`, timestamp: now }),
      };
      const ok = await guard(async () => {
        mergeJobs(await repo!.update([{ base: current, job }]));
      }, 'Could not update the action.');
      if (ok) notify('Action marked as done.');
      return ok;
    },
    [guard, mergeJobs, notify, repo],
  );

  const markFollowedUp = useCallback(
    async (jobId: string) => {
      const current = jobsRef.current.find((j) => j.id === jobId);
      if (!current) return false;
      const now = new Date().toISOString();
      const job: JobApplication = {
        ...current,
        followedUpAt: dayOf(now) ?? undefined,
        updatedAt: now,
        activityLog: appendLog(current, { source: 'manual', event: 'Followed up', summary: 'Sent a follow-up email', timestamp: now }),
      };
      const ok = await guard(async () => {
        mergeJobs(await repo!.update([{ base: current, job }]));
      }, 'Could not save the follow-up.');
      if (ok) notify(`Follow-up to ${current.company} recorded.`);
      return ok;
    },
    [guard, mergeJobs, notify, repo],
  );

  const [calendar, setCalendar] = useState<CalendarStatusResponse | null>(null);
  const loadCalendar = useCallback(async () => {
    const token = await getIdToken();
    setCalendar(token ? await calendarApi.status(token).catch(() => null) : null);
  }, [getIdToken]);

  // Asked only when there is an interview to add.
  const hasInterview = repo?.kind === 'firestore' && jobs.some((j) => interviewFor(j) !== null);
  useEffect(() => {
    if (!hasInterview) return;
    let cancelled = false;
    void getIdToken()
      .then((token) => (token ? calendarApi.status(token) : null))
      .catch(() => null)
      .then((s) => {
        if (!cancelled) setCalendar(s);
      });
    return () => {
      cancelled = true;
    };
  }, [hasInterview, getIdToken]);

  const connectCalendar = useCallback(async () => {
    const token = await getIdToken();
    if (!token) return;
    try {
      const { url } = await calendarApi.connect(token);
      window.location.assign(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open Google.', 'error');
    }
  }, [getIdToken, notify]);

  const disconnectCalendar = useCallback(async () => {
    const token = await getIdToken();
    if (!token) return;
    try {
      const r = await calendarApi.disconnect(token);
      if (!r.ok) throw new Error(r.error);
      notify('Google Calendar disconnected. Events already added stay in your calendar.', 'info');
    } catch (err) {
      notify((err instanceof Error && err.message) || 'Could not disconnect Google Calendar.', 'error');
    }
    await loadCalendar();
  }, [getIdToken, loadCalendar, notify]);

  const syncCalendar = useCallback(
    async (jobId: string, action: 'save' | 'remove') => {
      const token = await getIdToken();
      if (!token) return false;
      try {
        const r = await calendarApi.sync(token, jobId, action);
        if (!r.ok) {
          notify(r.error, 'error');
          if (r.code === 'not_connected') await loadCalendar();
          return false;
        }
        const current = jobsRef.current.find((j) => j.id === jobId);
        if (current) mergeJobs([{ ...current, interviewEvent: r.interviewEvent }]);
        notify(action === 'remove' ? 'Removed from Google Calendar.' : 'Saved to Google Calendar.');
        return true;
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not update Google Calendar.', 'error');
        return false;
      }
    },
    [getIdToken, loadCalendar, mergeJobs, notify],
  );

  const value = useMemo<JobsContextValue>(
    () => ({
      state,
      mode: repo?.kind ?? 'local',
      firebaseEnabled: isFirebaseConfigured,
      user,
      jobs,
      loadError,
      signIn,
      signOut,
      enterDemo,
      reload,
      refresh,
      addJob,
      updateJob,
      setStatus,
      undoStatus,
      deleteJob,
      importJobs,
      loadSampleData,
      pending,
      getIdToken,
      applyAutoTrack,
      addPendingAsJob,
      linkPendingToJob,
      dismissPending,
      addPendingAsJobs,
      dismissPendingMany,
      clearAction,
      markFollowedUp,
      calendar: repo?.kind === 'firestore' ? calendar : null,
      loadCalendar,
      connectCalendar,
      disconnectCalendar,
      syncCalendar,
    }),
    [
      state,
      repo,
      user,
      jobs,
      loadError,
      signIn,
      signOut,
      enterDemo,
      reload,
      refresh,
      addJob,
      updateJob,
      setStatus,
      undoStatus,
      deleteJob,
      importJobs,
      loadSampleData,
      pending,
      getIdToken,
      applyAutoTrack,
      addPendingAsJob,
      linkPendingToJob,
      dismissPending,
      addPendingAsJobs,
      dismissPendingMany,
      clearAction,
      markFollowedUp,
      calendar,
      loadCalendar,
      connectCalendar,
      disconnectCalendar,
      syncCalendar,
    ],
  );

  return <JobsContext.Provider value={value}>{children}</JobsContext.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <JobsProvider>{children}</JobsProvider>
    </ToastProvider>
  );
}

export function useJobs(): JobsContextValue {
  const ctx = useContext(JobsContext);
  if (!ctx) throw new Error('useJobs must be used inside <Providers>');
  return ctx;
}
