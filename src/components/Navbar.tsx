'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense } from 'react';
import { Cloud, HardDrive, KanbanSquare, LayoutDashboard, LogOut, MailCheck } from 'lucide-react';
import ThemeToggle from './ThemeToggle';
import { useJobs } from './Providers';

const LINKS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/board', label: 'Board', icon: KanbanSquare },
  { href: '/sync', label: 'Sync', icon: MailCheck },
] as const;

function NavLinks({ pathname }: { pathname: string | null }) {
  return (
    <ul className="flex items-center gap-1">
      {LINKS.map(({ href, label, icon: Icon }) => {
        const active = pathname !== null && (href === '/' ? pathname === '/' : pathname.startsWith(href));
        return (
          <li key={href}>
            <Link
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`focus-ring flex h-8 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors ${
                active ? 'bg-surface-2 text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {/* Icons only on phones so the bar fits 375px; the label stays available to screen readers. */}
              <span className="sr-only sm:not-sr-only">{label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The current path is runtime data, so the highlighted links stream in behind Suspense. */
function ActiveNavLinks() {
  return <NavLinks pathname={usePathname()} />;
}

function Logo() {
  return (
    <Link href="/" className="focus-ring flex items-center gap-2 rounded-md font-display text-lg font-semibold tracking-tight">
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-ink text-ink-fg" aria-hidden>
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
          <path d="M3 4h4M3 8h7M3 12h10" />
        </svg>
      </span>
      <span className="hidden sm:inline">
        Job<span className="text-accent">flow</span>
      </span>
    </Link>
  );
}

export default function Navbar() {
  const { mode, user, firebaseEnabled, state, signOut } = useJobs();

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg">
      <nav aria-label="Main" className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4 sm:gap-4 sm:px-6">
        <Logo />
        <Suspense fallback={<NavLinks pathname={null} />}>
          <ActiveNavLinks />
        </Suspense>

        <div className="ml-auto flex items-center gap-2">
          {state !== 'signed-out' && (
            <span
              title={mode === 'firestore' ? 'Synced with Firebase Firestore' : 'Stored in this browser (localStorage)'}
              className="hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted md:flex"
            >
              {mode === 'firestore' ? <Cloud className="h-3.5 w-3.5" aria-hidden /> : <HardDrive className="h-3.5 w-3.5" aria-hidden />}
              {mode === 'firestore' ? 'Cloud sync' : 'Demo · local'}
            </span>
          )}
          <ThemeToggle />
          {user?.photoURL && (
            // eslint-disable-next-line @next/next/no-img-element -- remote Google avatar, no need for next/image config
            <img src={user.photoURL} alt="" className="h-7 w-7 rounded-full" referrerPolicy="no-referrer" />
          )}
          {firebaseEnabled && state !== 'signed-out' && (
            <button
              type="button"
              onClick={() => void signOut()}
              className="focus-ring flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">{user ? 'Sign out' : 'Exit demo'}</span>
              <span className="sr-only sm:hidden">{user ? 'Sign out' : 'Exit demo'}</span>
            </button>
          )}
        </div>
      </nav>
    </header>
  );
}
