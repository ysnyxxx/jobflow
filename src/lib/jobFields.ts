/**
 * Cleans the company and role fields parsed from an email, for both the rule-based parser and
 * Gemini's output, so the two paths agree. Job boards and ATS senders are never a company, roles
 * lose sentence fragments ("… was successfully submitted"), and "Company/Role" is split.
 */

/** Job boards, ATS platforms and generic senders that must never be stored as the company. */
export const JOB_PLATFORMS = [
  'Jobstreet',
  'Jobstreet Applications',
  'SEEK',
  'LinkedIn',
  'Indeed',
  'Glassdoor',
  'TalentCloud',
  'TalentCloud.ai',
  'Workday',
  'Greenhouse',
  'Lever',
  'SmartRecruiters',
  'iCIMS',
  'Taleo',
  'MyCareersFuture',
  'Hiredly',
  'FastJobs',
  'no-reply',
  'noreply',
] as const;

/** Single words that mark a platform name, matched as whole words ("Jobstreet Applications", "LinkedIn Jobs"). */
const PLATFORM_WORDS = new Set([
  'jobstreet',
  'seek',
  'linkedin',
  'indeed',
  'glassdoor',
  'talentcloud',
  'workday',
  'myworkday',
  'greenhouse',
  'lever',
  'smartrecruiters',
  'icims',
  'taleo',
  'mycareersfuture',
  'hiredly',
  'fastjobs',
  'noreply',
  'successfactors',
  'jobsdb',
  'ziprecruiter',
  'maukerja',
]);

/** Email domains of the platforms above (for "<x@jobstreet.com>" style senders). */
export const PLATFORM_DOMAIN = /@(?:[\w-]+\.)*(?:jobstreet|seek|linkedin|indeed|glassdoor|talentcloud|workday|myworkday|myworkdayjobs|greenhouse|greenhouse-mail|lever|hire\.lever|smartrecruiters|icims|taleo|mycareersfuture|hiredly|fastjobs|successfactors|jobsdb)\./i;

export function isJobPlatform(name: string | null | undefined): boolean {
  if (!name) return false;
  const n = name.toLowerCase().trim();
  if (/^no[\s._-]?reply$/.test(n)) return true;
  return n
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .some((w) => PLATFORM_WORDS.has(w));
}

/** Words that make a string look like a job title. */
const ROLE_WORDS =
  /\b(?:engineer(?:ing)?|developer|programmer|intern(?:ship)?|analyst|manager|designer|tester|qa|scientist|consultant|specialist|executive|associate|architect|lead|administrator|officer|technician|trainee|graduate|devops|sre|coordinator|assistant|researcher|director|head)\b/i;

export function looksLikeRole(value: string): boolean {
  return ROLE_WORDS.test(value);
}

const trimEdges = (v: string) => v.replace(/^[\s"'“”‘’:–—|•·-]+|[\s"'“”‘’.,:;|•·–—-]+$/g, '');

/** The hiring company, or null for job boards, ATS senders and placeholders. */
export function cleanCompany(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let c = raw.replace(/\s+/g, ' ').trim();
  c = c.replace(/\s+via\s+.*$/i, ''); // "Konica Minolta via TalentCloud.ai"
  c = trimEdges(c);
  if (c.length < 2 || c.length > 120) return null;
  if (/^(?:unknown(?: company)?|n\/?a|none|null|-)$/i.test(c)) return null;
  return isJobPlatform(c) ? null : c;
}

/**
 * Just the job title: no "[123] Application for the position of" prefix and no trailing sentence
 * ("was successfully submitted to …", "at Boostorder", "position").
 */
export function cleanRole(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let r = raw.replace(/\s+/g, ' ').trim();
  r = r.replace(/^\s*\[[^\]]{1,20}\]\s*/, ''); // "[286264] …"
  r = r.replace(/^(?:(?:re|fwd?|fw)\s*:\s*)+/i, '');
  r = r.replace(/^(?:your\s+)?application\s+(?:for|to)\s+/i, '');
  r = r.replace(/^(?:the\s+)?(?:position|role|post|job|vacancy)\s+of\s+/i, '');
  r = r.replace(/^the\s+/i, '');
  // Sentence fragments after the title: "… was successfully submitted", "… has been received".
  r = r.replace(/\s+(?:was|were|is|are|has|have|had)(?:\s+.*)?$/i, '');
  // Trailing "at <Company>", "for <Team>", "to <Company>", "with <Company>".
  r = r.replace(/\s+(?:at|for|to|with)\s+.*$/i, '');
  r = r.replace(/\s+(?:position|role|opening|vacancy)$/i, '');
  r = trimEdges(r);
  if (r.length < 2 || r.length > 100) return null;
  if (/^(?:unknown(?: role)?|n\/?a|none|null|-)$/i.test(r)) return null;
  return r;
}

/** Splits "Boostorder/Software Engineer - .NET" when the right side is a title and the left is not. */
function splitCompanyRole(value: string): { company: string; role: string } | null {
  const i = value.indexOf('/');
  if (i <= 0) return null;
  const left = value.slice(0, i).trim();
  const right = value.slice(i + 1).trim();
  if (left.length < 2 || !right || looksLikeRole(left) || !looksLikeRole(right)) return null;
  return { company: left, role: right };
}

/** Cleans a parsed company/role pair together (each field can repair the other). */
export function normalizeJobFields(fields: { company: string | null; role: string | null }): { company: string | null; role: string | null } {
  let company = fields.company?.trim() || null;
  let role = fields.role?.trim() || null;

  const fromCompany = company ? splitCompanyRole(company) : null;
  if (fromCompany) {
    company = fromCompany.company;
    if (!cleanRole(role) || role === fields.company) role = fromCompany.role;
  }

  const cleanC = cleanCompany(company);
  let cleanR = cleanRole(role);

  // A role that starts with the company: "Boostorder/Software Engineer", "Boostorder - QA Intern".
  if (cleanR && cleanC) {
    const prefix = new RegExp(`^${cleanC.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[/:–—|-]\\s*`, 'i');
    if (prefix.test(cleanR)) cleanR = cleanRole(cleanR.replace(prefix, ''));
  }
  return { company: cleanC, role: cleanR };
}
