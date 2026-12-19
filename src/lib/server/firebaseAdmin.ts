import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

/*
 * Firebase Admin SDK, used only by Route Handlers. It bypasses Firestore security rules, which is
 * how the server reads the Gmail refresh token stored where browsers cannot reach it.
 * Returns null when the service-account variables are missing, so builds and demo mode still work.
 */

export const ADMIN_ENV = ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'] as const;

const APP_NAME = 'jobflow-admin';

export function missingAdminEnv(): string[] {
  return ADMIN_ENV.filter((k) => !process.env[k]?.trim());
}

/** Vercel and .env files often store the key with literal "\n" and surrounding quotes. */
export function adminPrivateKey(): string {
  return process.env
    .FIREBASE_PRIVATE_KEY!.trim()
    .replace(/^"|"$/g, '')
    .replace(/\\n/g, '\n');
}

let app: App | null = null;

export function getAdminDb(): Firestore | null {
  if (missingAdminEnv().length) return null;
  if (!app) {
    app = getApps().some((a) => a.name === APP_NAME)
      ? getApp(APP_NAME)
      : initializeApp(
          {
            credential: cert({
              projectId: process.env.FIREBASE_PROJECT_ID!.trim(),
              clientEmail: process.env.FIREBASE_CLIENT_EMAIL!.trim(),
              privateKey: adminPrivateKey(),
            }),
          },
          APP_NAME,
        );
  }
  return getFirestore(app);
}
