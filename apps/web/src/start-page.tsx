import { listWorkspacesRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import { Loaded } from './hub/loaded';
import { hubQuery } from './hub/queries';
import { SessionState } from './login/session-state';
import { readLastWorkspace } from './shared/browser-memory';
import { FrontPage } from './shared/front-page';

/** Leads to where the user left off. */
export function StartPage() {
  return (
    <FrontPage title="Opening" delayed>
      <SessionState expected="signed_in">{() => <ToWorkspace />}</SessionState>
    </FrontPage>
  );
}

function ToWorkspace() {
  const query = useQuery(hubQuery(listWorkspacesRoute, {}));
  return (
    <Loaded query={query} label="Loading workspaces">
      {({ workspaces }) => {
        const active = workspaces.filter(({ archived }) => !archived);
        const last = active.find(({ id }) => id === readLastWorkspace()) ?? active[0];
        return last ? (
          <Navigate to="/w/$workspaceId" params={{ workspaceId: last.id }} replace />
        ) : (
          <Navigate to="/welcome" replace />
        );
      }}
    </Loaded>
  );
}
