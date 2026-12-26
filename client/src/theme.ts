import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

/** Also read by public/theme.js, which sets the theme before the first paint. */
const THEME_KEY = 'ju_meal_theme';
const BROWSER_BAR: Record<Theme, string> = { light: '#1e3a5f', dark: '#121e2d' };

export function readChoice(stored: string | null): ThemeChoice {
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

export function resolveTheme(choice: ThemeChoice, deviceIsDark: boolean): Theme {
  if (choice !== 'system') return choice;
  return deviceIsDark ? 'dark' : 'light';
}

interface State {
  choice: ThemeChoice;
  theme: Theme;
}

let state: State = { choice: 'system', theme: 'light' };
const listeners = new Set<() => void>();
const deviceIsDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;

function apply(choice: ThemeChoice) {
  const theme = resolveTheme(choice, deviceIsDark());
  state = { choice, theme };
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BROWSER_BAR[theme]);
  listeners.forEach((listener) => listener());
}

/** Called once, before the app is drawn. Follows the device and other tabs from then on. */
export function startTheme() {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    // Storage is blocked: follow the device.
  }
  apply(readChoice(stored));
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => apply(state.choice));
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_KEY) apply(readChoice(event.newValue));
  });
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // The choice then lasts until the page is closed.
  }
  apply(choice);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): State {
  return useSyncExternalStore(subscribe, () => state);
}
