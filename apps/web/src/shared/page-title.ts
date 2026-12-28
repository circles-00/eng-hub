import { useEffect } from 'react';

/** Names the browser tab. The workspace comes second, so that several tabs can be told apart. */
export function usePageTitle(title: string, workspace?: string): void {
  useEffect(() => {
    document.title = [title, workspace, 'eng-system'].filter(Boolean).join(' · ');
  }, [title, workspace]);
}
