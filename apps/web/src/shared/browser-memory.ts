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

/** A setting of this browser that is one of a few words. */
export function setting<Value extends string>(
  name: string,
  values: readonly Value[],
  usual: Value,
) {
  const key = `eng.${name}`;
  return {
    read: () => values.find((value) => value === localStorage.getItem(key)) ?? usual,
    remember: (value: Value) => localStorage.setItem(key, value),
  };
}

/** Any text, empty when there is none. */
export function words(name: string) {
  const key = `eng.${name}`;
  return {
    read: () => localStorage.getItem(key) ?? '',
    remember(value: string) {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    },
  };
}

/** A size of this browser, in pixels. */
export function size(name: string, usual: number) {
  const key = `eng.${name}`;
  return {
    read: () => Number(localStorage.getItem(key)) || usual,
    remember: (value: number) => localStorage.setItem(key, String(value)),
  };
}

export const rememberTheme = (chosen: Theme) => localStorage.setItem(theme, chosen);
