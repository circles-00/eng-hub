import { listWorkspacesRoute } from '@eng/contracts';
import { Button, Link } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from '@tanstack/react-router';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { FrontPage } from '../shared/front-page';
import { NewWorkspaceForm } from './new-workspace-form';

/** Where a hub without any active workspace starts. */
export function WelcomePage() {
  const query = useQuery(hubQuery(listWorkspacesRoute, {}));
  return (
    <FrontPage title="Create a workspace">
      <p>
        A workspace keeps one job or project apart from the others, with its own connections, rules
        and machines. Its colour shows where you are.
      </p>
      <Loaded query={query} label="Loading workspaces">
        {({ workspaces }) => {
          const [archived] = workspaces;
          return (
            <>
              <NewWorkspaceForm existing={workspaces}>
                {(pending) => (
                  <Button variant="main" type="submit" pending={pending}>
                    Create workspace
                  </Button>
                )}
              </NewWorkspaceForm>
              {archived && (
                <p>
                  Or{' '}
                  <Link>
                    <RouterLink
                      to="/w/$workspaceId/workspaces"
                      params={{ workspaceId: archived.id }}
                    >
                      restore an archived workspace
                    </RouterLink>
                  </Link>
                  .
                </p>
              )}
            </>
          );
        }}
      </Loaded>
    </FrontPage>
  );
}
