import type { JobApplication } from '@/types/job';

/*
 * Links an email to a company through the sender's domain: "talent@konicaminolta.com" belongs to
 * "Konica Minolta Malaysia" even when the email signs off as "Konica Minolta Business Solutions".
 * Job boards, recruiting systems and personal mailboxes serve many companies, so they never count.
 */

/** Domain names (without the ending) that send mail for many companies. */
const SHARED = new Set([
  // Job boards and recruiting systems
  'jobstreet', 'seek', 'linkedin', 'indeed', 'indeedemail', 'glassdoor', 'jobsdb', 'ziprecruiter', 'maukerja', 'ricebowl', 'hiredly', 'wobb',
  'fastjobs', 'mycareersfuture', 'foundit', 'monster', 'kalibrr', 'glints', 'nodeflair', 'prosple', 'gradconnection', 'gradsingapore', 'talentcloud',
  'impress', 'workday', 'myworkday', 'myworkdayjobs', 'greenhouse', 'lever', 'ashbyhq', 'smartrecruiters', 'icims', 'taleo',
  'successfactors', 'sapsf', 'workable', 'workablemail', 'bamboohr', 'breezy', 'recruitee', 'teamtailor', 'jobvite', 'avature',
  'eightfold', 'phenompeople', 'oraclecloud', 'pageuppeople', 'zohorecruit', 'manatal', 'freshteam', 'personio', 'jazzhr', 'applytojob', 'brassring',
  // Tests, video interviews and scheduling
  'hackerrank', 'hackerrankforwork', 'codility', 'codesignal', 'testgorilla', 'hirevue', 'shl', 'pymetrics', 'mettl', 'qualified', 'coderbyte',
  'calendly', 'zoom', 'docusign',
  // Personal mail, link hosts and mail services
  'gmail', 'googlemail', 'google', 'outlook', 'hotmail', 'live', 'yahoo', 'icloud', 'proton', 'protonmail', 'microsoft', 'forms', 'bit', 'example',
  'sendgrid', 'mailgun', 'amazonses', 'mailchimp', 'notion', 'github',
]);

const SECOND_LEVEL = new Set(['com', 'co', 'edu', 'org', 'net', 'gov', 'ac', 'or', 'ne']);

/** Also covers mail variants such as "recruitee-email" and "hirevue-app". */
const isShared = (label: string) => SHARED.has(label) || SHARED.has(label.split('-')[0]);

interface Site {
  /** "konicaminolta" */
  label: string;
  /** "konicaminolta.com.my" */
  domain: string;
}

function siteOf(host: string): Site | null {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length < 2 || parts.some((p) => !/^[a-z0-9-]+$/.test(p))) return null;
  const suffix = parts.length > 2 && parts.at(-1)!.length === 2 && SECOND_LEVEL.has(parts.at(-2)!) ? 2 : 1;
  const label = parts.at(-suffix - 1)!;
  if (/^\d+$/.test(label) || isShared(label)) return null;
  return { label, domain: parts.slice(-suffix - 1).join('.') };
}

function senderSite(from: string): Site | null {
  const host = from.match(/@([A-Za-z0-9.-]+)\s*>?\s*$/)?.[1];
  return host ? siteOf(host) : null;
}

/** The sender's own company domain ("careers@mail.acme.com.my" → "acme.com.my"), or null for a shared one. */
export function senderDomain(from: string): string | null {
  return senderSite(from)?.domain ?? null;
}

function urlDomain(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return siteOf(new URL(url).hostname)?.domain ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether a domain name is this company's name: its first words run together ("fdmgroup" for
 * "FDM Group Malaysia"), or an acronym in it ("nus" for "National University of Singapore (NUS)").
 */
export function domainNamesCompany(label: string, company: string): boolean {
  const target = label.replace(/-/g, '');
  if (target.length < 3) return false;
  const words = company.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  let run = '';
  for (const w of words) {
    run += w.toLowerCase();
    if (run === target) return true;
    if (run.length > target.length) break;
  }
  return words.some((w) => w.length >= 3 && w === w.toUpperCase() && w.toLowerCase() === target);
}

export interface DomainCandidates {
  jobs: JobApplication[];
  /**
   * name: the domain is the company's own name. history: only earlier emails or the job link point
   * to it, which an unknown recruiting system could also explain, so it needs a closer role match.
   */
  by: 'name' | 'history';
}

/** Tracked jobs at the company that owns the sender's domain. */
export function jobsAtSenderDomain(jobs: JobApplication[], from: string): DomainCandidates | null {
  const site = senderSite(from);
  if (!site) return null;
  const named = jobs.filter((j) => domainNamesCompany(site.label, j.company));
  if (named.length) return { jobs: named, by: 'name' };
  const linked = jobs.filter((j) => urlDomain(j.url) === site.domain || j.activityLog?.some((e) => e.emailDomain === site.domain));
  // A domain seen at two companies is a shared service that is missing from the list above.
  const companies = new Set(linked.map((j) => j.company.toLowerCase().trim()));
  return companies.size === 1 ? { jobs: linked, by: 'history' } : null;
}
