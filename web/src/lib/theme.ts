// The light and dark themes. <html data-theme="dark"> is set before the first paint by the script in
// index.html's head; every colour is a CSS variable (styles/app.css), so switching redraws nothing.
import { useSyncExternalStore } from 'react';

export const THEME_KEY = 'cg-theme';

/** Whether this browser remembers "dark" (light otherwise, also without storage). */
export function themeStored(): boolean {
  try { return localStorage.getItem(THEME_KEY) === 'dark'; } catch { return false; }
}

const listeners = new Set<() => void>();

/** Show a theme: on <html>, and as the colour a phone's browser gives its own bars. */
export function applyTheme(dark: boolean): void {
  const root = document.documentElement;
  if (dark) root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!dark) {
    meta?.remove();
  } else {
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = getComputedStyle(root).getPropertyValue('--topbar').trim();
  }
  listeners.forEach((l) => l());
}

export const isDark = (): boolean => document.documentElement.getAttribute('data-theme') === 'dark';

/** The switch: remember the other theme and show it. */
export function toggleTheme(): void {
  const dark = !isDark();
  try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch { /* for this visit only */ }
  applyTheme(dark);
}

/** Start: show the stored theme, and follow a switch made in another tab of the panel. */
export function initTheme(): void {
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) applyTheme(themeStored());
  });
  applyTheme(isDark());
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};

/** Whether the dark theme is on, for the switches. */
export function useDark(): boolean {
  return useSyncExternalStore(subscribe, isDark, () => false);
}
