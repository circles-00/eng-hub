import { listWorkspacesRoute, type Workspace } from '@eng/contracts';
import { AppShell, applyTheme, applyWorkspaceColour, ButtonLink, MenuLink } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useMatches, useNavigate, useParams } from '@tanstack/react-router';
import {
  BookOpen,
  FolderGit2,
  GitPullRequest,
  History,
  KeyRound,
  Laptop,
  LayoutGrid,
  Moon,
  Plug,
  Settings,
  Sun,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { HubNotice } from '../hub/hub-notice';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useLive } from '../hub/use-live';
import { useWaitingReviews } from '../reviews/use-waiting-reviews';
import { readTheme, rememberLastWorkspace, rememberTheme } from '../shared/browser-memory';
import { FrontPage } from '../shared/front-page';
import layout from '../shared/layout.module.css';
import { ArchivedNotice } from '../workspaces/archived-notice';
import { SwitchGuard } from './switch-guard';
import { CurrentWorkspace } from './workspace';

export function WorkspaceShell() {
  const { workspaceId } = useParams({ from: '/w/$workspaceId' });
  const query = useQuery(hubQuery(listWorkspacesRoute, {}));
  if (!query.data) {
    return (
      <FrontPage title="Opening">
        <Loaded query={query} label="Loading the workspace">
          {() => null}
        </Loaded>
      </FrontPage>
    );
  }
  const { workspaces } = query.data;
  const workspace = workspaces.find(({ id }) => id === workspaceId);
  return workspace ? (
    <Shell workspace={workspace} workspaces={workspaces} />
  ) : (
    <FrontPage title="Workspace not found">
      <p>No workspace exists at this address. It may belong to another hub.</p>
      <div className={layout.actions}>
        <ButtonLink variant="main" link={<Link to="/" />}>
          Go to the last workspace
        </ButtonLink>
      </div>
    </FrontPage>
  );
}

function Shell({ workspace, workspaces }: { workspace: Workspace; workspaces: Workspace[] }) {
  const navigate = useNavigate();
  const { dark, switchTheme } = useDarkTheme();
  const space = useMatches({ select: (matches) => matches.at(-1)?.staticData.space });
  const params = { workspaceId: workspace.id };
  const options = workspaces
    .filter(({ id, archived }) => !archived || id === workspace.id)
    .map(({ id, name }) => ({ value: id, label: name }));

  useEffect(() => applyWorkspaceColour(workspace.colour), [workspace.colour]);
  useLive(workspace.id, !workspace.damaged);
  useEffect(() => rememberLastWorkspace(workspace.id), [workspace.id]);

  return (
    <CurrentWorkspace value={workspace}>
      <AppShell
        compact={space !== undefined}
        fill={space === 'screen'}
        workspaces={options}
        workspace={workspace.id}
        onWorkspaceChange={(workspaceId) =>
          // The same section, in the other workspace.
          navigate({
            to: '.',
            params: (current: Record<string, string>) => ({ ...current, workspaceId }),
            search: {},
          })
        }
        workspaceLinks={
          <MenuLink
            icon={LayoutGrid}
            link={<Link to="/w/$workspaceId/workspaces" params={params} />}
          >
            Manage workspaces
          </MenuLink>
        }
        sections={[
          {
            label: 'Reviews',
            icon: GitPullRequest,
            count: useWaitingReviews(workspace) || undefined,
            link: <Link to="/w/$workspaceId/reviews" params={params} />,
          },
          {
            label: 'Projects',
            icon: FolderGit2,
            link: <Link to="/w/$workspaceId/projects" params={params} />,
          },
          {
            label: 'Connections',
            icon: Plug,
            link: <Link to="/w/$workspaceId/connections" params={params} />,
          },
          {
            label: 'Machines',
            icon: Laptop,
            link: <Link to="/w/$workspaceId/machines" params={params} />,
          },
          {
            label: 'Rules and skills',
            icon: BookOpen,
            link: <Link to="/w/$workspaceId/library" params={params} />,
          },
          {
            label: 'Audit log',
            icon: History,
            link: <Link to="/w/$workspaceId/audit" params={params} />,
          },
          {
            label: 'Settings',
            icon: Settings,
            link: <Link to="/w/$workspaceId/settings" params={params} />,
          },
        ]}
        rest={[
          {
            label: 'Workspaces',
            icon: LayoutGrid,
            link: <Link to="/w/$workspaceId/workspaces" params={params} />,
          },
          {
            label: 'Sign-in',
            icon: KeyRound,
            link: <Link to="/w/$workspaceId/sign-in" params={params} />,
          },
          {
            label: dark ? 'Light theme' : 'Dark theme',
            icon: dark ? Sun : Moon,
            link: <button type="button" onClick={switchTheme} />,
          },
        ]}
      >
        <HubNotice />
        {workspace.archived && !workspace.damaged && <ArchivedNotice workspace={workspace} />}
        {/* Nothing typed for one workspace may end up in another. */}
        <Outlet key={workspace.id} />
        <SwitchGuard workspaces={workspaces} />
      </AppShell>
    </CurrentWorkspace>
  );
}

function useDarkTheme() {
  const [dark, setDark] = useState(() => {
    const theme = readTheme();
    return theme === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
      : theme === 'dark';
  });

  function switchTheme() {
    const theme = dark ? 'light' : 'dark';
    applyTheme(theme);
    rememberTheme(theme);
    setDark(!dark);
  }

  return { dark, switchTheme };
}
