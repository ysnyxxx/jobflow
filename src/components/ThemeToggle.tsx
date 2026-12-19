'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { getThemePref, setThemePref, subscribeDarkClass, subscribeThemePref, type ThemePref } from '@/lib/theme';

const NEXT: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' };
const ICON = { light: Sun, dark: Moon, system: Monitor } as const;
const LABEL = { light: 'Light', dark: 'Dark', system: 'System' } as const;

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribeThemePref, getThemePref, () => 'system');
}

/** True when the dark theme is active (resolved from the class on <html>). */
export function useIsDark(): boolean {
  return useSyncExternalStore(
    subscribeDarkClass,
    () => document.documentElement.classList.contains('dark'),
    () => false,
  );
}

export default function ThemeToggle() {
  const pref = useThemePref();
  const Icon = ICON[pref];
  return (
    <button
      type="button"
      onClick={() => setThemePref(NEXT[pref])}
      aria-label={`Theme: ${LABEL[pref]}. Switch to ${LABEL[NEXT[pref]]}`}
      title={`Theme: ${LABEL[pref]}`}
      className="focus-ring flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-fg"
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}
