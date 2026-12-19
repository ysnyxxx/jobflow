import { runAutoTrack } from '@/lib/autoTrackService';
import { parseEmailWithRules } from '@/lib/emailParser';
import { fetchRecentJobEmails, getGmailAccessToken, missingGmailEnv } from '@/lib/server/gmail';
import { isGeminiConfigured, parseEmailWithGemini } from '@/lib/server/gemini';
import type { ParsedEmail, ParserKind } from '@/types/job';

/*
 * Phase 2 scaffold: daily Auto-Track run, triggered by Vercel Cron (vercel.json).
 * Vercel sends "Authorization: Bearer $CRON_SECRET" with each cron request.
 *
 * Pipeline: Gmail (read-only) → parser (Gemini, else rules) → autoTrackService → Firestore.
 * The Firestore write is not implemented yet: it needs the Firebase Admin SDK and a service
 * account, so for now the route returns what it would change (a dry run).
 */

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return Response.json({ ok: false, error: 'CRON_SECRET is not configured, so this endpoint is disabled.' }, { status: 503 });
  }
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const missing = missingGmailEnv();
  if (missing.length) {
    return Response.json({
      ok: false,
      configured: false,
      message: 'Gmail sync is not set up yet. Add these environment variables to enable it.',
      missing,
    });
  }

  try {
    const emails = await fetchRecentJobEmails(await getGmailAccessToken());
    const useGemini = isGeminiConfigured();
    const items: { email: (typeof emails)[number]; parsed: ParsedEmail; parser: ParserKind }[] = [];
    for (const email of emails) {
      let parsed: ParsedEmail | null = null;
      if (useGemini) parsed = await parseEmailWithGemini(email).catch(() => null);
      items.push({ email, parsed: parsed ?? parseEmailWithRules(email), parser: parsed ? 'gemini' : 'rules' });
    }

    // TODO(phase 2): load the user's jobs and pending items from Firestore with the Admin SDK
    // (users/{AUTOTRACK_USER_ID}/jobs and /pending), then write result.changedJobs and result.newPending back.
    const result = runAutoTrack([], [], items);

    return Response.json({
      ok: true,
      dryRun: true,
      fetched: emails.length,
      parser: useGemini ? 'gemini' : 'rules',
      counts: result.counts,
      emails: items.map(({ email, parsed }) => ({ subject: email.subject, event: parsed.event, company: parsed.company, role: parsed.role })),
    });
  } catch (err) {
    console.error('Email sync failed:', err);
    return Response.json({ ok: false, error: err instanceof Error ? err.message : 'Email sync failed' }, { status: 500 });
  }
}
