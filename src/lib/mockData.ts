import type { JobApplication, JobInput } from '@/types/job';

const DAY = 24 * 60 * 60 * 1000;

const SAMPLES: (JobInput & { daysAgo: number })[] = [
  { company: 'Nimbus Labs', role: 'Graduate Software Engineer', reqId: 'NL-2026-014', location: 'Singapore', score: 4.7, status: 'Interview', url: 'https://example.com/jobs/nimbus-grad-swe', notes: 'Technical interview booked. Revise system design basics and React hooks.', daysAgo: 1 },
  { company: 'Pixelforge Studios', role: 'Unity Developer', reqId: 'PF-UNITY-07', location: 'Kuala Lumpur, MY', score: 4.5, status: 'Assessment', url: 'https://example.com/jobs/pixelforge-unity', notes: 'Take-home: small 2D prototype in Unity within 72h.', daysAgo: 2 },
  { company: 'Brightpath Fintech', role: 'Software Test Engineer', reqId: 'BPF-QA-221', location: 'Singapore (Hybrid)', score: 4.3, status: 'Applied', url: 'https://example.com/jobs/brightpath-qa', notes: 'Emphasise Playwright + CI experience.', daysAgo: 3 },
  { company: 'Harbour Logistics', role: 'Full-Stack Developer (Graduate)', reqId: 'HL-FS-031', location: 'Penang, MY', score: 3.9, status: 'To Apply', url: 'https://example.com/jobs/harbour-fullstack', notes: 'Tailor resume to Node.js + PostgreSQL.', daysAgo: 4 },
  { company: 'Cobalt Health', role: 'QA Automation Engineer', reqId: 'CH-QAA-09', location: 'Remote (APAC)', score: 4.1, status: 'Applied', url: 'https://example.com/jobs/cobalt-qa-automation', notes: 'Referral from university alumni group.', daysAgo: 5 },
  { company: 'Northwind Games', role: 'Junior Gameplay Programmer', reqId: 'NWG-GP-12', location: 'Singapore', score: 3.8, status: 'On Hold', url: 'https://example.com/jobs/northwind-gameplay', notes: 'Hiring freeze until Q1 — recruiter will follow up.', daysAgo: 9 },
  { company: 'Aurora Cloud', role: 'Graduate Software Engineer — Platform', reqId: 'AC-GSE-2026', location: 'Singapore', score: 4.9, status: 'Offer', url: 'https://example.com/jobs/aurora-platform', notes: 'Verbal offer received. Waiting for written offer and benefits breakdown.', daysAgo: 0 },
  { company: 'Lumen Retail', role: 'Frontend Engineer (React)', reqId: 'LR-FE-44', location: 'Kuala Lumpur, MY', score: 3.4, status: 'Rejected', url: 'https://example.com/jobs/lumen-frontend', notes: 'Rejected after online assessment. Practise timed DSA questions.', daysAgo: 12 },
  { company: 'Quantix Analytics', role: 'Software Engineer in Test', reqId: 'QX-SET-05', location: 'Remote', score: 4.0, status: 'Assessment', url: 'https://example.com/jobs/quantix-set', notes: 'HackerRank test: 90 minutes, 3 questions.', daysAgo: 6 },
  { company: 'Greenline Energy', role: 'Associate Software Developer', reqId: 'GE-ASD-18', location: 'Johor Bahru, MY', score: 3.2, status: 'To Apply', url: 'https://example.com/jobs/greenline-dev', notes: '', daysAgo: 8 },
  { company: 'Skyport Systems', role: 'Graduate Backend Engineer', reqId: 'SS-BE-77', location: 'Singapore', score: 4.4, status: 'Interview', url: 'https://example.com/jobs/skyport-backend', notes: 'Second round with engineering manager. Prepare STAR stories.', daysAgo: 2 },
  { company: 'Mosaic EdTech', role: 'Unity / XR Developer', reqId: 'ME-XR-03', location: 'Remote (SEA)', score: 3.6, status: 'Rejected', url: 'https://example.com/jobs/mosaic-xr', notes: 'Position filled internally.', daysAgo: 15 },
];

/** Builds the demo dataset with timestamps relative to now so "Recently updated" looks realistic. */
export function createSampleJobs(now: number = Date.now()): JobApplication[] {
  return SAMPLES.map(({ daysAgo, ...job }, i) => ({
    ...job,
    id: `sample-${i + 1}`,
    updatedAt: new Date(now - daysAgo * DAY - i * 60_000).toISOString(),
  }));
}
