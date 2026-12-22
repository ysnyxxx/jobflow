import { expect, test } from '@playwright/test';
import { jobInputFromSuggestion, autoFieldsFromSuggestion, runAutoTrack } from '../../src/lib/autoTrackService';
import { buildActionItem, describeLink, extractCandidateLinks, gmailThreadUrl, isSafeHttpUrl, resolveLink } from '../../src/lib/emailLinks';
import { parseEmailWithRules } from '../../src/lib/emailParser';
import { fromUnknown, pendingFromUnknown, toFirestore } from '../../src/lib/jobCodec';
import { readBatchAnswer, sanitizeParsed } from '../../src/lib/server/gemini';
import { undoStatusChange } from '../../src/lib/undoStatus';
import type { ActionItem, JobApplication } from '../../src/types/job';

const NOW = '2026-12-20T03:00:00.000Z';
const TEST_URL = 'https://www.hackerrank.com/tests/abc123def456/login?token=S3CRET&b=2';
const GMAIL = 'https://mail.google.com/mail/u/0/#all/18c1f2ab';

test.describe('extractCandidateLinks', () => {
  test('reads anchors with their wording and decodes the address', () => {
    const html = `<style>a{background:url(https://cdn.example/x)}</style><p>Hi</p>
      <a class="btn" title="a > b" href="${TEST_URL.replace(/&/g, '&amp;')}"><b>Start</b>&nbsp;test</a>
      <a href='https://forms.example.com/f/1'>Form</a> or visit https://acme.example.com/help-me.`;
    expect(extractCandidateLinks(html)).toEqual([
      { id: 1, url: TEST_URL, text: 'Start test' },
      { id: 2, url: 'https://forms.example.com/f/1', text: 'Form' },
      { id: 3, url: 'https://acme.example.com/help-me', text: '' },
    ]);
  });

  test('drops noise', () => {
    const noise = [
      ['mailto:hr@acme.example', 'Email us'],
      ['https://acme.example/u/1', 'Unsubscribe'],
      ['https://acme.example/unsubscribe?id=1', 'here'],
      ['https://acme.example/privacy-policy', 'Policy'],
      ['https://acme.example/legal', 'Terms of Service'],
      ['https://acme.example/cookies', ''],
      ['https://www.facebook.com/acme', 'Facebook'],
      ['https://www.linkedin.com/company/acme', 'LinkedIn'],
      ['https://fonts.googleapis.com/css2?family=Inter', ''],
      ['https://acme.example/logo.PNG', ''],
    ];
    const html = noise.map(([href, text]) => `<a href="${href}">${text}</a>`).join('');
    expect(extractCandidateLinks(`${html}<img src="https://track.example/pixel.gif"><a href="https://acme.example/test/9">Begin</a>`)).toEqual([
      { id: 1, url: 'https://acme.example/test/9', text: 'Begin' },
    ]);
  });

  test('removes duplicates and keeps the wording of an image button', () => {
    const a = (text: string) => `<a href="https://acme.example/t/1">${text}</a>`;
    expect(extractCandidateLinks(a('<img src="x">') + a('Start') + a('Start again'))).toEqual([{ id: 1, url: 'https://acme.example/t/1', text: 'Start' }]);
  });

  test('uses plain text when there is no HTML link, without trailing punctuation', () => {
    const text = 'Start here (https://acme.example/t/1). Or <https://acme.example/t/2>, thanks. https://acme.example/a_(b)';
    expect(extractCandidateLinks(null, text).map((l) => l.url)).toEqual(['https://acme.example/t/1', 'https://acme.example/t/2', 'https://acme.example/a_(b)']);
    expect(extractCandidateLinks('<p>No link</p>', text)).toHaveLength(3);
    expect(extractCandidateLinks(null, null)).toEqual([]);
  });

  test('rejects unsafe protocols', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:alert(1)', 'file:///c:/x', '/relative', '//acme.example/x', 'ftp://acme.example', '', null, 5]) {
      expect(isSafeHttpUrl(bad), String(bad)).toBe(false);
    }
    expect(extractCandidateLinks('<a href="javascript:alert(1)">Start test</a><a href="java&#115;cript:alert(1)">Go</a><a href="data:text/html,x">Open</a>')).toEqual([]);
  });
});

test.describe('action items', () => {
  const links = extractCandidateLinks(`<a href="${TEST_URL}">Start test</a><a href="https://acme.example.com/jobs">Our site</a>`);
  const email = { links, gmailUrl: GMAIL };
  const raw = { isJobRelated: true, company: 'Acme', role: 'QA Engineer', reqId: null, event: 'Assessment', actionRequired: 'Complete the test', actionDeadline: null, interviewAt: null, summary: 's' };

  test('a number is mapped back to the exact URL; anything else is no link', () => {
    expect(resolveLink(links, 1)).toBe(TEST_URL);
    for (const id of [0, 3, -1, 1.5, '1', null, undefined, 'https://evil.example/x']) expect(resolveLink(links, id), String(id)).toBeNull();
    expect(resolveLink([{ id: 1, url: 'javascript:alert(1)', text: '' }], 1)).toBeNull();
  });

  test('the prompt shows wording and host, never tokens', () => {
    expect(describeLink(links[0])).toBe('[1] "Start test" www.hackerrank.com/tests/…/login');
  });

  test('Gemini answers become an action item, and a wrong number falls back to Gmail', () => {
    const answer = { ...raw, actionType: 'assessment', actionLinkId: 1, actionWindow: '48 hours', actionSummary: 'Coding test' };
    expect(sanitizeParsed(answer, email).actionItem).toEqual({ type: 'assessment', url: TEST_URL, deadline: '48 hours', summary: 'Coding test', gmailUrl: GMAIL });
    expect(sanitizeParsed({ ...answer, actionLinkId: 9, actionDeadline: '2026-12-25' }, email).actionItem).toMatchObject({ url: null, deadline: '2026-12-25', gmailUrl: GMAIL });
    expect(sanitizeParsed({ ...answer, actionType: 'pay' }, email).actionItem).toBeNull();
    expect(sanitizeParsed({ ...answer, isJobRelated: false }, email).actionItem).toBeNull();
    expect(sanitizeParsed(answer).actionItem).toBeNull();
  });

  test('in a batch, a number refers to the links of its own email', () => {
    const other = { subject: '', from: '', body: '', links: extractCandidateLinks('<a href="https://b.example/form">Form</a>'), gmailUrl: null };
    const answers = [{ ...raw, index: 2, actionType: 'form', actionLinkId: 1 }, { ...raw, index: 1, actionType: 'assessment', actionLinkId: 1 }];
    expect(readBatchAnswer(answers, 2, [{ subject: '', from: '', body: '', ...email }, other]).map((p) => p?.actionItem?.url)).toEqual([TEST_URL, 'https://b.example/form']);
  });

  test('Gmail links open the thread for the connected account', () => {
    expect(gmailThreadUrl('18c1f2ab')).toBe(GMAIL);
    expect(gmailThreadUrl('18c1f2ab', 'a+b@gmail.com')).toBe('https://mail.google.com/mail/u/0/?authuser=a%2Bb%40gmail.com#all/18c1f2ab');
    expect(gmailThreadUrl('x/../y')).toBeNull();
    expect(gmailThreadUrl(null)).toBeNull();
  });

  test('rules never guess a link', () => {
    const body = 'Please complete the HackerRank coding test within 5 days.';
    expect(parseEmailWithRules({ subject: 'Next step', from: '', body, ...email }).actionItem).toMatchObject({ type: 'assessment', url: null, gmailUrl: GMAIL });
    expect(parseEmailWithRules({ subject: 'Next step', from: '', body }).actionItem).toBeNull();
  });

  const item = buildActionItem(email, { type: 'assessment', linkId: 1, deadline: '48 hours', summary: 'Coding test' })!;
  const job: JobApplication = { id: 'a', company: 'Acme', role: 'QA Engineer', location: 'KL', score: 4, status: 'Applied', updatedAt: NOW };
  const run = (j: JobApplication, event: 'Assessment' | 'Interview' | null, actionItem: ActionItem | null, id: string) =>
    runAutoTrack([j], [], [{ email: { id, from: '', subject: 'x', body: '' }, parsed: { ...sanitizeParsed({ ...raw, event }), actionItem }, parser: 'gemini' }], NOW).changedJobs[0];

  test('is saved on the job, survives storage and reminders, and goes with the stage or undo', () => {
    const invited = run(job, 'Assessment', item, 'm1');
    expect(invited.actionItem).toEqual(item);
    expect(fromUnknown('a', toFirestore(invited))?.actionItem).toEqual(item);

    const reminded = run(invited, 'Assessment', { ...item, url: null, deadline: '2026-12-24' }, 'm2');
    expect(reminded.actionItem).toEqual({ ...item, deadline: '2026-12-24' });

    const interview = run(invited, 'Interview', null, 'm3');
    expect(interview.actionItem).toBeUndefined();
    expect(undoStatusChange(fromUnknown('a', toFirestore(interview))!)!.actionItem).toEqual(item);
  });

  test('is kept on a pending email and moves to the job made from it', () => {
    const email = { id: 'm1', from: '', subject: 'x', body: '' };
    const pending = runAutoTrack([], [], [{ email, parsed: { ...sanitizeParsed(raw), actionItem: item }, parser: 'gemini' }], NOW).newPending[0];
    const stored = pendingFromUnknown(pending.id, toFirestore(pending))!;
    expect(stored.parsed.actionItem).toEqual(item);
    expect({ ...jobInputFromSuggestion(stored), ...autoFieldsFromSuggestion(stored, NOW) }.actionItem).toEqual(item);
  });

  test('unsafe stored links are not shown', () => {
    const stored = { ...job, actionItem: { ...item, url: 'javascript:alert(1)', gmailUrl: 'https://evil.example/' } };
    expect(fromUnknown('a', { ...stored })?.actionItem).toMatchObject({ url: null, gmailUrl: null });
  });
});
