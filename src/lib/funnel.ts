import type { JobApplication } from '@/types/job';
import { outcomeOf } from './applicationHistory';

/* Reply and interview rates, grouped by the kind of role or by where the job was found. */

export const DIRECTIONS = ['Software / Full-stack', 'QA', 'Game / Unity', 'AI', 'Mobile', 'Graduate programme', 'Other'] as const;
export type Direction = (typeof DIRECTIONS)[number];

type Rule = [Direction, RegExp];

const PROGRAMME = /\b(?:graduate|associate|talent|trainee|competency|management) (?:trainee )?program(?:me)?\b|\bmanagement trainee\b|\bcampus recruitment\b/i;

/** Tried on the job title, in order: the first match wins. */
const ROLE_RULES: Rule[] = [
  ['Graduate programme', PROGRAMME],
  ['QA', /\bqa\b|\bquality assurance\b|\btesters?\b|\btest (?:automation|development|engineer)|\bengineer in test\b|\bsdet\b/i],
  ['Mobile', /\bflutter\b|\bandroid\b|\bios\b|\breact native\b|\bmobile (?:app|application|developer|engineer)/i],
  ['Game / Unity', /\bgames?\b|\bgameplay\b|\bunity\b|\bunreal\b|\broblox\b|\bxr\b/i],
  ['AI', /\b(?:ai|artificial intelligence|machine learning|ml|llm|genai)\b(?![- ](?:assisted|driven|first))/i],
];

/** Tried on the Sheet's Category when the title says nothing specific. */
const CATEGORY_RULES: Rule[] = [
  ['Graduate programme', /\bgraduate (?:programme|program|training)\b|\btech graduate\b|\bdigital graduate\b/i],
  ['QA', /^(?:mnc )?qa\b/i],
  ['Mobile', /^mobile app\b/i],
  ['Game / Unity', /\bgame (?:dev|studio|co-dev|& animation)|\bunity\b|\bxr\b/i],
  ['AI', /^ai\b(?!-)/i],
];

const SOFTWARE =
  /\b(?:software|developer|programmer|full[- ]?stack|front[- ]?end|back[- ]?end|web|devops|sre|swe|computing|\.net|java|php|rpa)\b/i;
/** Support, analyst and infrastructure titles that mention software in passing. */
const NOT_SOFTWARE = /\b(?:support|consultant|analyst|coordinator|network|security|executive|data center)\b/i;

export function directionOf(job: Pick<JobApplication, 'role' | 'category'>): Direction {
  const category = job.category ?? '';
  const hit = ROLE_RULES.find(([, re]) => re.test(job.role)) ?? CATEGORY_RULES.find(([, re]) => re.test(category));
  if (hit) return hit[0];
  if (NOT_SOFTWARE.test(job.role)) return 'Other';
  return SOFTWARE.test(job.role) || SOFTWARE.test(category) ? 'Software / Full-stack' : 'Other';
}

export const CHANNELS = ['Jobstreet', 'LinkedIn', 'Indeed', 'Other job site', 'Company site', 'No link'] as const;
export type Channel = (typeof CHANNELS)[number];

export function channelOf(job: Pick<JobApplication, 'url'>): Channel {
  let host: string;
  try {
    host = new URL(job.url ?? '').hostname;
  } catch {
    return 'No link';
  }
  if (/(?:^|\.)(?:jobstreet|seek|jobsdb)\./i.test(host)) return 'Jobstreet';
  if (/(?:^|\.)linkedin\./i.test(host)) return 'LinkedIn';
  if (/(?:^|\.)indeed\./i.test(host)) return 'Indeed';
  if (/(?:^|\.)(?:glassdoor|hiredly|maukerja|ricebowl|mycareersfuture|foundit|glints|nodeflair|prosple|gradconnection|talentcloud|careers-page|myislandjob|fastjobs)\./i.test(host)) {
    return 'Other job site';
  }
  return 'Company site'; // includes the recruiting system a company uses, such as Workday
}

export interface FunnelRow {
  name: string;
  applied: number;
  replied: number;
  interviewed: number;
  /** Average days to the first reply, over the replies with known dates. */
  avgDays: number | null;
}

/** Below this many applications a rate says little. */
export const SMALL_SAMPLE = 10;

export function buildFunnel(jobs: JobApplication[], by: 'direction' | 'channel'): { rows: FunnelRow[]; total: FunnelRow } {
  const make = (name: string) => ({ name, applied: 0, replied: 0, interviewed: 0, days: [] as number[] });
  const groups = new Map<string, ReturnType<typeof make>>((by === 'direction' ? DIRECTIONS : CHANNELS).map((n) => [n, make(n)]));
  const total = make('All applications');
  for (const job of jobs) {
    const outcome = outcomeOf(job);
    if (!outcome) continue;
    for (const g of [groups.get(by === 'direction' ? directionOf(job) : channelOf(job))!, total]) {
      g.applied++;
      if (outcome.replied) g.replied++;
      if (outcome.interviewed) g.interviewed++;
      if (outcome.daysToReply !== null) g.days.push(outcome.daysToReply);
    }
  }
  const finish = ({ days, ...g }: ReturnType<typeof make>): FunnelRow => ({ ...g, avgDays: days.length ? days.reduce((a, b) => a + b, 0) / days.length : null });
  return { rows: [...groups.values()].filter((g) => g.applied).map(finish).sort((a, b) => b.applied - a.applied), total: finish(total) };
}
