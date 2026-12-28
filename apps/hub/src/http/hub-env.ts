import type { StoredSession, WorkspaceContext } from '@eng/core';
import type { LiveSocket } from '../live/live-sockets';

/** What middleware has put in place by the time a handler runs. */
export interface HubEnv {
  Bindings: {
    /** Upgrades a request to a socket. Not there when a test calls the app directly. */
    server?: Bun.Server<LiveSocket>;
  };
  Variables: {
    /** On every route that needs one. */
    session: StoredSession;
    /** On routes inside a workspace. */
    workspace: WorkspaceContext;
  };
}
