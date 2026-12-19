'use client';

import { HardDrive } from 'lucide-react';
import type { ReactNode } from 'react';
import { btnGhost, btnSecondary } from './ui';
import { useJobs } from './Providers';

/** Shows a sign-in screen when Firebase is configured and nobody is signed in. */
export default function AuthGate({ children }: { children: ReactNode }) {
  const { state, signIn, enterDemo } = useJobs();
  if (state !== 'signed-out') return <>{children}</>;

  return (
    <div className="mx-auto max-w-md px-2 py-16 sm:py-24">
      <p className="text-sm font-medium text-accent">Job application tracker</p>
      <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight">Every application, one board.</h1>
      <p className="mt-3 text-muted">Track roles from &ldquo;to apply&rdquo; to offer, see what needs attention, and keep notes in one place. Sign in to sync across devices.</p>
      <div className="mt-8 space-y-2">
        <button type="button" onClick={() => void signIn()} className={`${btnSecondary} h-11 w-full`}>
          <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden>
            <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z" />
            <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
          </svg>
          Sign in with Google
        </button>
        <button type="button" onClick={enterDemo} className={`${btnGhost} h-11 w-full`}>
          <HardDrive className="h-4 w-4" aria-hidden />
          Explore the demo without signing in
        </button>
      </div>
      <p className="mt-3 text-center text-xs text-subtle">Demo data stays in this browser only.</p>
    </div>
  );
}
