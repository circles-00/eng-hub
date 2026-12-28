import type { Workspace } from '@eng/contracts';
import { createContext, use } from 'react';
import { usePageTitle } from '../shared/page-title';

export const CurrentWorkspace = createContext<Workspace | undefined>(undefined);

/** The workspace in the address. */
export function useWorkspace(): Workspace {
  const workspace = use(CurrentWorkspace);
  if (!workspace) throw new Error('This page must be inside the workspace shell');
  return workspace;
}

/** For each page inside the shell: names the browser tab. */
export function useWorkspacePage(title: string): Workspace {
  const workspace = useWorkspace();
  usePageTitle(title, workspace.name);
  return workspace;
}
