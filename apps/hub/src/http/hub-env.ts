import type { StoredSession, WorkspaceContext } from '@eng/core';

/** What middleware has put in place by the time a handler runs. */
export interface HubEnv {
  Variables: {
    /** On every route that needs one. */
    session: StoredSession;
    /** On routes inside a workspace. */
    workspace: WorkspaceContext;
  };
}
