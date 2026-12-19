import { JWT } from 'google-auth-library';
import { adminPrivateKey, missingAdminEnv } from './firebaseAdmin';

/*
 * Reads the Google Sheet with the Firebase service account (FIREBASE_CLIENT_EMAIL /
 * FIREBASE_PRIVATE_KEY), read-only. No user OAuth: share the Sheet with the service account's
 * email as a Viewer, and enable the Google Sheets API in the same Google Cloud project.
 */

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const DEFAULT_RANGE = 'A1:Z'; // first visible tab

export function missingSheetsSetup(): string[] {
  return [...(process.env.GOOGLE_SHEET_ID?.trim() ? [] : ['GOOGLE_SHEET_ID']), ...missingAdminEnv()];
}

/** The Sheet ID. A full link (".../spreadsheets/d/<id>/edit?usp=sharing") also works. */
export function sheetId(): string {
  return parseSheetId(process.env.GOOGLE_SHEET_ID!);
}

export function parseSheetId(value: string): string {
  const v = value.trim().replace(/^["']|["']$/g, '');
  return v.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/)?.[1] ?? v;
}

export function sheetRange(): string {
  return process.env.GOOGLE_SHEET_RANGE?.trim() || DEFAULT_RANGE;
}

export function serviceAccountEmail(): string | null {
  return process.env.FIREBASE_CLIENT_EMAIL?.trim() || null;
}

/** A failure the user can fix, with the fix in the message. */
export class SheetsError extends Error {}

function explain(err: unknown): SheetsError {
  const e = err as { status?: number; response?: { status?: number; data?: { error?: { message?: string; status?: string } } }; message?: string };
  const status = e?.response?.status ?? e?.status;
  const detail = e?.response?.data?.error?.message ?? e?.message ?? '';
  if (status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(detail)) {
    return new SheetsError('The Google Sheets API is turned off. Enable it in Google Cloud Console for this Firebase project, then try again.');
  }
  if (status === 403) {
    return new SheetsError(`The service account cannot open the Sheet. Share the Sheet with ${serviceAccountEmail() ?? 'the service account'} (Viewer).`);
  }
  if (status === 404) return new SheetsError('Sheet not found. Check GOOGLE_SHEET_ID (the long ID in the Sheet\'s URL).');
  if (status === 400 && /range/i.test(detail)) return new SheetsError(`GOOGLE_SHEET_RANGE "${sheetRange()}" is not valid. Use a range such as Sheet1!A1:Z.`);
  return new SheetsError(`Could not read the Sheet${status ? ` (HTTP ${status})` : ''}.`);
}

/** The Sheet's cells as displayed (formatted values), one array per row. */
export async function fetchSheetValues(): Promise<string[][]> {
  const client = new JWT({ email: serviceAccountEmail()!, key: adminPrivateKey(), scopes: [SCOPE] });
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId())}/values/${encodeURIComponent(sheetRange())}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;
  try {
    const res = await client.request<{ values?: unknown[][] }>({ url });
    return (res.data.values ?? []).map((row) => row.map((c) => (c === null || c === undefined ? '' : String(c))));
  } catch (err) {
    console.error('Google Sheets read failed:', err);
    throw explain(err);
  }
}
