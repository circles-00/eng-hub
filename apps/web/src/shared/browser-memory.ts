import type { Theme } from '@eng/ui';

// Kept per browser, because it is about this device and not about the user's data.

const lastWorkspace = 'eng.last-workspace';
const theme = 'eng.theme';

export const readLastWorkspace = () => localStorage.getItem(lastWorkspace);

export const rememberLastWorkspace = (id: string) => localStorage.setItem(lastWorkspace, id);

export function readTheme(): Theme {
  const saved = localStorage.getItem(theme);
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

export const rememberTheme = (chosen: Theme) => localStorage.setItem(theme, chosen);
