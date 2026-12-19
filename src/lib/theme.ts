export type ThemePref = 'light' | 'dark' | 'system';

const KEY = 'jobflow:theme';
const listeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  const v = window.localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

function systemDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTheme(pref: ThemePref): void {
  const dark = pref === 'dark' || (pref === 'system' && systemDark());
  const root = document.documentElement;
  // Switch instantly: without this, every element with transition-colors fades separately.
  root.classList.add('theme-switching');
  root.classList.toggle('dark', dark);
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => root.classList.remove('theme-switching')));
}

export function setThemePref(pref: ThemePref): void {
  if (pref === 'system') window.localStorage.removeItem(KEY);
  else window.localStorage.setItem(KEY, pref);
  applyTheme(pref);
  listeners.forEach((l) => l());
}

/** Subscribe to preference changes and to OS theme changes (which matter in "system" mode). */
export function subscribeThemePref(cb: () => void): () => void {
  listeners.add(cb);
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystem = () => {
    if (getThemePref() === 'system') applyTheme('system');
    cb();
  };
  mq.addEventListener('change', onSystem);
  return () => {
    listeners.delete(cb);
    mq.removeEventListener('change', onSystem);
  };
}

/** Subscribe to the resolved theme, i.e. the `dark` class on <html>. */
export function subscribeDarkClass(cb: () => void): () => void {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => obs.disconnect();
}

/** Runs in <head> before first paint so there is no light-mode flash for dark users. */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('${KEY}');var d=p==='dark'||(p!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
