import { createContext, type ReactNode } from 'react';

/** What the app shell shows on every page. On desktop, `PageHeader` gives it its place. */
export const ShellStatus = createContext<ReactNode>(null);
