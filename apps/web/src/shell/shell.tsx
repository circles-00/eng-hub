import { listWorkspacesRoute, readTodayRoute, type Workspace } from '@eng/contracts';
import { AppShell, applyTheme, applyWorkspaceColour, ButtonLink, MenuLink } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Link,
  Outlet,
  useLocation,
  useMatches,
  useNavigate,
  useParams,
} from '@tanstack/react-router';
import {
  BookOpen,
  Bot,
  Calendar,
  Clock,
  FolderGit2,
  GitPullRequest,
  History,
  KeyRound,
  Laptop,
  LayoutGrid,
  ListTodo,
  Moon,
  Plug,
  Settings,
  Sun,
  Ticket,
  User,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { needsUser } from '../agents/agent-words';
import { useAgents } from '../agents/use-agents';
import { useUserQuestions } from '../agents/user-questions';
import { DayNotice, DayShellProvider, DayShellStatus } from '../day/day-shell-context';
import { browserTimeZone } from '../day/format-duration';
import { whatNeedsYou } from '../day/needs-you';
import { HubNotice } from '../hub/hub-notice';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useLive } from '../hub/use-live';
import { Notices } from '../notices/notices';
import { useWaitingReviews } from '../reviews/use-waiting-reviews';
import { readTheme, rememberLastWorkspace, rememberTheme } from '../shared/browser-memory';
import { FrontPage } from '../shared/front-page';
import layout from '../shared/layout.module.css';
import { ArchivedNotice } from '../workspaces/archived-notice';
import { SwitchGuard } from './switch-guard';
import { CurrentWorkspace } from './workspace';

const listsOfItems = ['reviews', 'tickets', 'agents', 'projects', 'machines', 'library'] as const;

export function WorkspaceShell() {
  const { workspaceId } = useParams({ from: '/w/$workspaceId' });
  const query = useQuery(hubQuery(listWorkspacesRoute, {}));
  if (!query.data) {
    return (
      <FrontPage title="Opening" delayed={!query.error}>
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
  const page = useMatches({ select: (matches): string | undefined => matches.at(-1)?.fullPath });
  // Something of one workspace isn't in another, but a list of its kind is.
  const list = listsOfItems.find((name) => page?.startsWith(`/w/$workspaceId/${name}/$`));
  const pathname = useLocation({ select: (loc) => loc.pathname });
  const params = { workspaceId: workspace.id };
  const wsPrefix = `/w/${workspace.id}/`;
  const isInSetup =
    pathname.startsWith(`${wsPrefix}projects`) ||
    pathname.startsWith(`${wsPrefix}connections`) ||
    pathname.startsWith(`${wsPrefix}machines`) ||
    pathname.startsWith(`${wsPrefix}library`) ||
    pathname.startsWith(`${wsPrefix}shared-library`);
  const isInSettings = pathname.startsWith(`${wsPrefix}settings`);
  const isInWorkspaceGroup = isInSettings || pathname.startsWith(`${wsPrefix}audit`);
  const options = workspaces
    .filter(({ id, archived }) => !archived || id === workspace.id)
    .map(({ id, name }) => ({ value: id, label: name }));

  const agents = useAgents(workspace.id, !workspace.damaged);
  const questions = useUserQuestions(workspace.id, !workspace.damaged);
  const agentsCount =
    (agents.data?.agents.filter(needsUser).length ?? 0) + (questions.data?.questions.length ?? 0);
  const todayQuery = useQuery({
    ...hubQuery(readTodayRoute, {
      params: { workspaceId: workspace.id },
      query: { tz: browserTimeZone() },
    }),
    enabled: !workspace.damaged,
  });
  const needsYouCount = todayQuery.data ? whatNeedsYou(todayQuery.data).count : 0;
  const hasCalendar = (todayQuery.data?.schedule.calendarsCount ?? 0) > 0;

  useEffect(() => applyWorkspaceColour(workspace.colour), [workspace.colour]);
  useLive(workspace.id, !workspace.damaged);
  useEffect(() => rememberLastWorkspace(workspace.id), [workspace.id]);

  return (
    <CurrentWorkspace value={workspace}>
      <DayShellProvider>
        <AppShell
          compact={space !== undefined}
          fill={space === 'screen'}
          workspaces={options}
          workspace={workspace.id}
          onWorkspaceChange={(workspaceId) =>
            navigate({
              to: list ? `/w/$workspaceId/${list}` : '.',
              params: (current: Record<string, string>) => ({ ...current, workspaceId }),
              search: {},
            })
          }
          status={<DayShellStatus />}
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
              items: [
                {
                  label: 'Today',
                  icon: ListTodo,
                  count: needsYouCount || undefined,
                  link: <Link to="/w/$workspaceId/today" params={params} />,
                },
                {
                  label: 'Reviews',
                  icon: GitPullRequest,
                  count: useWaitingReviews(workspace) || undefined,
                  link: <Link to="/w/$workspaceId/reviews" params={params} />,
                },
                {
                  label: 'Agents',
                  icon: Bot,
                  count: agentsCount || undefined,
                  link: <Link to="/w/$workspaceId/agents" params={params} />,
                },
                {
                  label: 'Tickets',
                  icon: Ticket,
                  link: <Link to="/w/$workspaceId/tickets" params={params} />,
                },
                {
                  label: 'Time',
                  icon: Clock,
                  link: <Link to="/w/$workspaceId/time" params={params} />,
                },
                ...(hasCalendar
                  ? [
                      {
                        label: 'Calendar',
                        icon: Calendar,
                        link: <Link to="/w/$workspaceId/calendar" params={params} />,
                      },
                    ]
                  : []),
              ],
            },
            {
              label: 'Setup',
              collapsible: true,
              active: isInSetup,
              items: [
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
              ],
            },
            {
              label: 'Workspace',
              collapsible: true,
              active: isInWorkspaceGroup,
              items: [
                {
                  label: 'Audit log',
                  icon: History,
                  link: <Link to="/w/$workspaceId/audit" params={params} />,
                },
                {
                  label: 'Settings',
                  icon: Settings,
                  active: isInSettings,
                  link: (
                    <Link
                      to="/w/$workspaceId/settings"
                      params={params}
                      activeOptions={{ exact: true }}
                    />
                  ),
                  children: [
                    {
                      label: 'General',
                      link: (
                        <Link
                          to="/w/$workspaceId/settings"
                          params={params}
                          activeOptions={{ exact: true }}
                        />
                      ),
                    },
                    {
                      label: 'Agent defaults',
                      link: <Link to="/w/$workspaceId/settings/agents" params={params} />,
                    },
                    {
                      label: 'AI reviews',
                      link: <Link to="/w/$workspaceId/settings/reviews" params={params} />,
                    },
                    {
                      label: 'Tool usage',
                      link: <Link to="/w/$workspaceId/settings/usage" params={params} />,
                    },
                    {
                      label: 'Integrations',
                      link: <Link to="/w/$workspaceId/settings/integrations" params={params} />,
                    },
                  ],
                },
              ],
            },
          ]}
          rest={[]}
          account={{
            label: 'My account',
            icon: User,
            items: [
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
            ],
          }}
        >
          <HubNotice />
          <DayNotice />
          {workspace.archived && !workspace.damaged && <ArchivedNotice workspace={workspace} />}
          {/* Nothing typed for one workspace may end up in another. */}
          <Outlet key={workspace.id} />
          <SwitchGuard workspaces={workspaces} />
        </AppShell>
        <Notices workspaces={workspaces} />
      </DayShellProvider>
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
