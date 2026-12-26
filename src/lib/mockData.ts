import type { ActivityLogEntry, EmailEvent, JobApplication, JobInput } from '@/types/job';
import { TIME_ZONE, dayOf } from './dates';

const DAY = 24 * 60 * 60 * 1000;

/** appliedDaysAgo / interviewInDays / reply: the dates behind the reminders and reply rates. */
type Sample = JobInput & { daysAgo: number; appliedDaysAgo?: number; interviewInDays?: number; meeting?: { round: string; interviewer: string }; testInDays?: number; reply?: [status: EmailEvent, daysAgo: number][] };

const SAMPLES: Sample[] = [
  { company: 'Nimbus Labs', role: 'Graduate Software Engineer', reqId: 'NL-2026-014', location: 'Singapore', score: 4.7, status: 'Interview', url: 'https://example.com/jobs/nimbus-grad-swe', notes: 'Technical interview booked. Revise system design basics and React hooks.', category: 'Software', appliedDaysAgo: 12, interviewInDays: 2, meeting: { round: 'Technical Interview', interviewer: 'Maya Tan, Engineering Manager' }, reply: [['Interview', 3]], daysAgo: 1 },
  { company: 'Pixelforge Studios', role: 'Unity Developer', reqId: 'PF-UNITY-07', location: 'Kuala Lumpur, MY', score: 4.5, status: 'Assessment', url: 'https://my.jobstreet.com/', notes: 'Take-home: small 2D prototype in Unity within 72h.', category: 'Game Dev', appliedDaysAgo: 10, reply: [['Assessment', 4]], daysAgo: 2 },
  { company: 'Brightpath Fintech', role: 'Software Test Engineer', reqId: 'BPF-QA-221', location: 'Singapore (Hybrid)', score: 4.3, status: 'Applied', url: 'https://my.jobstreet.com/', notes: 'Emphasise Playwright + CI experience.', category: 'QA', appliedDaysAgo: 15, daysAgo: 3 },
  { company: 'Harbour Logistics', role: 'Full-Stack Developer (Graduate)', reqId: 'HL-FS-031', location: 'Penang, MY', score: 3.9, status: 'To Apply', url: 'https://example.com/jobs/harbour-fullstack', notes: 'Tailor resume to Node.js + PostgreSQL.', daysAgo: 4 },
  { company: 'Cobalt Health', role: 'QA Automation Engineer', reqId: 'CH-QAA-09', location: 'Remote (APAC)', score: 4.1, status: 'Applied', url: 'https://my.jobstreet.com/', notes: 'Referral from university alumni group.', category: 'QA', appliedDaysAgo: 8, daysAgo: 5 },
  { company: 'Northwind Games', role: 'Junior Gameplay Programmer', reqId: 'NWG-GP-12', location: 'Singapore', score: 3.8, status: 'On Hold', url: 'https://example.com/jobs/northwind-gameplay', notes: 'Hiring freeze until Q1 — recruiter will follow up.', category: 'Game Dev', appliedDaysAgo: 20, daysAgo: 9 },
  { company: 'Aurora Cloud', role: 'Graduate Software Engineer — Platform', reqId: 'AC-GSE-2026', location: 'Singapore', score: 4.9, status: 'Offer', url: 'https://example.com/jobs/aurora-platform', notes: 'Verbal offer received. Waiting for written offer and benefits breakdown.', category: 'Software', appliedDaysAgo: 30, reply: [['Interview', 21], ['Offer', 1]], daysAgo: 0 },
  { company: 'Lumen Retail', role: 'Frontend Engineer (React)', reqId: 'LR-FE-44', location: 'Kuala Lumpur, MY', score: 3.4, status: 'Rejected', url: 'https://my.jobstreet.com/', notes: 'Rejected after online assessment. Practise timed DSA questions.', category: 'Software', appliedDaysAgo: 22, reply: [['Assessment', 17], ['Rejected', 12]], daysAgo: 12 },
  { company: 'Quantix Analytics', role: 'Software Engineer in Test', reqId: 'QX-SET-05', location: 'Remote', score: 4.0, status: 'Assessment', url: 'https://www.linkedin.com/jobs/', notes: 'HackerRank test: 90 minutes, 3 questions.', category: 'QA', appliedDaysAgo: 11, reply: [['Assessment', 6]], testInDays: 3, daysAgo: 6 },
  { company: 'Greenline Energy', role: 'Associate Software Developer', reqId: 'GE-ASD-18', location: 'Johor Bahru, MY', score: 3.2, status: 'To Apply', url: 'https://example.com/jobs/greenline-dev', notes: '', daysAgo: 8 },
  { company: 'Skyport Systems', role: 'Graduate Backend Engineer', reqId: 'SS-BE-77', location: 'Singapore', score: 4.4, status: 'Interview', url: 'https://www.linkedin.com/jobs/', notes: 'Second round with engineering manager. Prepare STAR stories.', category: 'Software', appliedDaysAgo: 18, interviewInDays: -6, reply: [['Interview', 11]], daysAgo: 2 },
  { company: 'Mosaic EdTech', role: 'Unity / XR Developer', reqId: 'ME-XR-03', location: 'Remote (SEA)', score: 3.6, status: 'Rejected', url: 'https://www.linkedin.com/jobs/', notes: 'Position filled internally.', category: 'Game Dev', appliedDaysAgo: 24, reply: [['Rejected', 15]], daysAgo: 15 },
];

/** Raise this when the samples change, so browsers that already have them get the new ones. */
const SAMPLE_VERSION = 2;

/** When the samples in this browser were created, and from which version. */
export interface SampleStamp {
  version: number;
  seededAt: string; // ISO timestamp
}

export const sampleStamp = (now: Date): SampleStamp => ({ version: SAMPLE_VERSION, seededAt: now.toISOString() });

/**
 * Replaces samples from an older version or an earlier day, whose "in 2 days" has gone stale.
 * Samples edited since, deleted samples and the user's own jobs are left alone. Without a stamp
 * (saved before stamps existed) edits cannot be told apart, so every sample is replaced once.
 * Returns null when nothing has to change.
 */
export function refreshSamples(jobs: JobApplication[], stamp: SampleStamp | null, now: Date = new Date()): JobApplication[] | null {
  if (stamp?.version === SAMPLE_VERSION && dayOf(stamp.seededAt) === dayOf(now)) return null;
  const fresh = new Map(createSampleJobs(now.getTime()).map((j) => [j.id, j]));
  // An unedited sample still has exactly the time it was created with.
  const original = stamp && new Map(createSampleJobs(Date.parse(stamp.seededAt)).map((j) => [j.id, j.updatedAt]));
  return jobs.map((j) => (original && original.get(j.id) !== j.updatedAt ? j : (fresh.get(j.id) ?? j)));
}

/** Builds the demo dataset with timestamps relative to now so "Recently updated" looks realistic. */
export function createSampleJobs(now: number = Date.now()): JobApplication[] {
  const day = (daysAgo: number) => dayOf(new Date(now - daysAgo * DAY)) ?? undefined;
  return SAMPLES.map(({ daysAgo, appliedDaysAgo, interviewInDays, meeting, testInDays, reply, ...job }, i) => {
    let from: ActivityLogEntry['fromStatus'] = 'Applied';
    const activityLog = reply?.map(([status, ago], n): ActivityLogEntry => {
      const entry: ActivityLogEntry = {
        id: `sample-${i + 1}-${n + 1}`,
        source: 'manual',
        event: 'Status changed',
        summary: `Status changed from ${from} to ${status}`,
        timestamp: new Date(now - ago * DAY).toISOString(),
        fromStatus: from,
        toStatus: status,
      };
      from = status;
      return entry;
    });
    return {
      ...job,
      ...(appliedDaysAgo === undefined ? {} : { appliedAt: day(appliedDaysAgo) }),
      ...(interviewInDays === undefined ? {} : { interviewAt: `${day(-interviewInDays)}T10:00` }),
      ...(meeting && interviewInDays !== undefined
        ? {
            interviewEvent: {
              date: day(-interviewInDays) ?? null,
              startTime: '10:00',
              endTime: '11:00',
              timezone: TIME_ZONE,
              meetingUrl: 'https://example.com/meet/demo',
              location: null,
              ...meeting,
              status: 'confirmed' as const,
              gmailUrl: null, // no Gmail in demo mode
            },
          }
        : {}),
      ...(testInDays === undefined
        ? {}
        : {
            actionItem: {
              type: 'assessment' as const,
              url: 'https://example.com/assessments/demo',
              deadline: day(-testInDays) ?? null,
              summary: 'Coding test, about 60 minutes',
              gmailUrl: null, // no Gmail in demo mode
            },
          }),
      ...(activityLog ? { activityLog } : {}),
      id: `sample-${i + 1}`,
      updatedAt: new Date(now - daysAgo * DAY - i * 60_000).toISOString(),
    };
  });
}
