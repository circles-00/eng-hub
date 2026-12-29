import { listConnectionsRoute, listWorkspacesRoute, type Workspace } from '@eng/contracts';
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
        return last ? <ToFirstPage workspace={last} /> : <Navigate to="/welcome" replace />;
      }}
    </Loaded>
  );
}

/** Today, or Connections while there is nothing yet that could fill it. */
function ToFirstPage({ workspace: { id, damaged } }: { workspace: Workspace }) {
  const params = { workspaceId: id };
  const query = useQuery({ ...hubQuery(listConnectionsRoute, { params }), enabled: !damaged });
  if (query.isPending && !damaged) return null;
  const isNew = query.data?.connections.length === 0;
  return (
    <Navigate
      to={isNew ? '/w/$workspaceId/connections' : '/w/$workspaceId/today'}
      params={params}
      replace
    />
  );
}
