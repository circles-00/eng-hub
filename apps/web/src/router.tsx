import { changeListSchema, defaultRuleNames, deviceNameSchema } from '@eng/contracts';
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from '@tanstack/react-router';
import { z } from 'zod';
import { NotFoundPage } from './not-found-page';
import { PageFailed } from './page-failed';
import { WorkspaceShell } from './shell/shell';
import { StartPage } from './start-page';
import { WorkspaceData } from './workspaces/workspace-data';

// Each page is a file of its own, loaded when it is first opened.
const AddMachinePage = lazyRouteComponent(
  () => import('./machines/add-machine-page'),
  'AddMachinePage',
);
const AgentPage = lazyRouteComponent(() => import('./agents/agent-page'), 'AgentPage');
const AgentsPage = lazyRouteComponent(() => import('./agents/agents-page'), 'AgentsPage');
const AgentSettingsPage = lazyRouteComponent(
  () => import('./workspaces/agent-settings-page'),
  'AgentSettingsPage',
);
const AuditPage = lazyRouteComponent(() => import('./audit/audit-page'), 'AuditPage');
const CalendarPage = lazyRouteComponent(() => import('./day/calendar-page'), 'CalendarPage');
const ConnectionsPage = lazyRouteComponent(
  () => import('./connections/connections-page'),
  'ConnectionsPage',
);
const IntegrationsSettingsPage = lazyRouteComponent(
  () => import('./workspaces/integrations-page'),
  'IntegrationsSettingsPage',
);
const LibraryPage = lazyRouteComponent(() => import('./library/library-page'), 'LibraryPage');
const LoginPage = lazyRouteComponent(() => import('./login/login-page'), 'LoginPage');
const MachinePage = lazyRouteComponent(() => import('./machines/machine-page'), 'MachinePage');
const MachinesPage = lazyRouteComponent(() => import('./machines/machines-page'), 'MachinesPage');
const ProjectItemPage = lazyRouteComponent(
  () => import('./library/project-item-page'),
  'ProjectItemPage',
);
const ProjectPage = lazyRouteComponent(() => import('./library/project-page'), 'ProjectPage');
const ProjectsPage = lazyRouteComponent(() => import('./projects/projects-page'), 'ProjectsPage');
const ReviewPage = lazyRouteComponent(() => import('./review/review-page'), 'ReviewPage');
const ReviewsPage = lazyRouteComponent(() => import('./reviews/reviews-page'), 'ReviewsPage');
const ReviewSettingsPage = lazyRouteComponent(
  () => import('./workspaces/review-settings-page'),
  'ReviewSettingsPage',
);
const SettingsPage = lazyRouteComponent(() => import('./workspaces/settings-page'), 'SettingsPage');
const SetupPage = lazyRouteComponent(() => import('./login/setup-page'), 'SetupPage');
const SharedItemPage = lazyRouteComponent(() => import('./library/item-page'), 'SharedItemPage');
const SubmitPage = lazyRouteComponent(() => import('./review/submit-page'), 'SubmitPage');
const SignInPage = lazyRouteComponent(() => import('./login/sign-in-page'), 'SignInPage');
const TerminalsPage = lazyRouteComponent(
  () => import('./terminals/terminals-page'),
  'TerminalsPage',
);
const TicketPage = lazyRouteComponent(() => import('./day/ticket-page'), 'TicketPage');
const TicketsPage = lazyRouteComponent(() => import('./day/tickets-page'), 'TicketsPage');
const TimePage = lazyRouteComponent(() => import('./day/time-page'), 'TimePage');
const TodayPage = lazyRouteComponent(() => import('./day/today-page'), 'TodayPage');
const ToolUsagePage = lazyRouteComponent(
  () => import('./workspaces/tool-usage-page'),
  'ToolUsagePage',
);
const WelcomePage = lazyRouteComponent(() => import('./workspaces/welcome-page'), 'WelcomePage');
const WorkspaceItemPage = lazyRouteComponent(
  () => import('./library/item-page'),
  'WorkspaceItemPage',
);
const WorkspacesPage = lazyRouteComponent(
  () => import('./workspaces/workspaces-page'),
  'WorkspacesPage',
);

const rootRoute = createRootRoute({ notFoundComponent: NotFoundPage });

const outside = { getParentRoute: () => rootRoute };

/** Only an address inside the app, so that a link can't lead elsewhere after signing in. */
const loginSearch = z.object({ back: z.string().startsWith('/w/').optional().catch(undefined) });

const librarySearch = z.object({
  shared: z.literal(true).optional().catch(undefined),
  projects: z.literal(true).optional().catch(undefined),
  /** One of the hub's own rules, to read. */
  rule: z.enum(defaultRuleNames).optional().catch(undefined),
});

/** The kind and name of something that the project takes from its workspace, to read. */
const projectSearch = z.object({ read: z.string().optional().catch(undefined) });

/** The device to add. */
const addMachineSearch = z.object({ device: deviceNameSchema.optional().catch(undefined) });

const ticketSearch = z.object({ site: z.string().optional().catch(undefined) });

const reviewsSearch = z.object({ list: changeListSchema.optional().catch(undefined) });

const reviewSearch = reviewsSearch.extend({
  /** The file that is open, where the screen has room for one at a time. */
  file: z.string().optional().catch(undefined),
});

const agentSearch = z.object({
  show: z.literal('changes').optional().catch(undefined),
  /** Where the user came from, so Back returns there instead of the agents list. */
  from: z
    .string()
    .refine((path) => path.startsWith('/w/') && !path.startsWith('//'))
    .optional()
    .catch(undefined),
});

const workspaceRoute = createRoute({
  ...outside,
  path: '/w/$workspaceId',
  component: WorkspaceShell,
});

const inside = { getParentRoute: () => workspaceRoute };

const dataRoute = createRoute({ ...inside, id: 'data', component: WorkspaceData });

const insideData = { getParentRoute: () => dataRoute };

const routeTree = rootRoute.addChildren([
  createRoute({ ...outside, path: '/', component: StartPage }),
  createRoute({ ...outside, path: '/setup', component: SetupPage }),
  createRoute({
    ...outside,
    path: '/login',
    component: LoginPage,
    validateSearch: loginSearch,
  }),
  createRoute({ ...outside, path: '/welcome', component: WelcomePage }),
  workspaceRoute.addChildren([
    createRoute({
      ...inside,
      path: '/',
      beforeLoad: ({ params }) => {
        throw redirect({ to: '/w/$workspaceId/today', params, replace: true });
      },
    }),
    dataRoute.addChildren([
      createRoute({ ...insideData, path: 'today', component: TodayPage }),
      createRoute({ ...insideData, path: 'calendar', component: CalendarPage }),
      createRoute({ ...insideData, path: 'tickets', component: TicketsPage }),
      createRoute({
        ...insideData,
        path: 'tickets/$ticketKey',
        component: TicketPage,
        validateSearch: ticketSearch,
      }),
      createRoute({ ...insideData, path: 'time', component: TimePage }),
      createRoute({ ...insideData, path: 'connections', component: ConnectionsPage }),
      createRoute({
        ...insideData,
        path: 'reviews',
        component: ReviewsPage,
        validateSearch: reviewsSearch,
      }),
      createRoute({
        ...insideData,
        path: 'reviews/$changeId',
        component: ReviewPage,
        validateSearch: reviewSearch,
        staticData: { space: 'screen' },
      }),
      createRoute({
        ...insideData,
        path: 'reviews/$changeId/submit',
        component: SubmitPage,
        validateSearch: reviewsSearch,
        staticData: { space: 'wide' },
      }),
      createRoute({ ...insideData, path: 'agents', component: AgentsPage }),
      createRoute({
        ...insideData,
        path: 'agents/$agentId',
        component: AgentPage,
        validateSearch: agentSearch,
        staticData: { space: 'screen' },
      }),
      createRoute({ ...insideData, path: 'projects', component: ProjectsPage }),
      createRoute({
        ...insideData,
        path: 'projects/$projectId',
        component: ProjectPage,
        validateSearch: projectSearch,
      }),
      createRoute({
        ...insideData,
        path: 'projects/$projectId/library/$itemId',
        component: ProjectItemPage,
      }),
      createRoute({ ...insideData, path: 'machines', component: MachinesPage }),
      createRoute({
        ...insideData,
        path: 'machines/add',
        component: AddMachinePage,
        validateSearch: addMachineSearch,
      }),
      createRoute({ ...insideData, path: 'machines/$machineId', component: MachinePage }),
      createRoute({
        ...insideData,
        path: 'machines/$machineId/terminals',
        component: TerminalsPage,
        staticData: { space: 'screen' },
      }),
      createRoute({
        ...insideData,
        path: 'library',
        component: LibraryPage,
        validateSearch: librarySearch,
      }),
      createRoute({ ...insideData, path: 'library/$itemId', component: WorkspaceItemPage }),
      createRoute({ ...insideData, path: 'shared-library/$itemId', component: SharedItemPage }),
      createRoute({ ...insideData, path: 'audit', component: AuditPage }),
      createRoute({ ...insideData, path: 'settings', component: SettingsPage }),
      createRoute({ ...insideData, path: 'settings/agents', component: AgentSettingsPage }),
      createRoute({ ...insideData, path: 'settings/reviews', component: ReviewSettingsPage }),
      createRoute({ ...insideData, path: 'settings/usage', component: ToolUsagePage }),
      createRoute({
        ...insideData,
        path: 'settings/integrations',
        component: IntegrationsSettingsPage,
      }),
    ]),
    createRoute({ ...inside, path: 'workspaces', component: WorkspacesPage }),
    createRoute({ ...inside, path: 'sign-in', component: SignInPage }),
  ]),
]);

export const router = createRouter({
  routeTree,
  scrollRestoration: true,
  defaultPreload: 'intent',
  defaultErrorComponent: PageFailed,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }

  interface StaticDataRouteOption {
    /** `wide` gives one opened thing the space of the sidebar. `screen` also scrolls inside. */
    space?: 'wide' | 'screen';
  }
}
