import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { AuditPage } from './audit/audit-page';
import { ConnectionsPage } from './connections/connections-page';
import { TicketPage } from './day/ticket-page';
import { TicketsPage } from './day/tickets-page';
import { TimePage } from './day/time-page';
import { TodayPage } from './day/today-page';
import { SharedItemPage, WorkspaceItemPage } from './library/item-page';
import { LibraryPage } from './library/library-page';
import { LoginPage } from './login/login-page';
import { SetupPage } from './login/setup-page';
import { SignInPage } from './login/sign-in-page';
import { AddMachinePage } from './machines/add-machine-page';
import { MachinePage } from './machines/machine-page';
import { MachinesPage } from './machines/machines-page';
import { NotFoundPage } from './not-found-page';
import { WorkspaceShell } from './shell/shell';
import { StartPage } from './start-page';
import { SettingsPage } from './workspaces/settings-page';
import { WelcomePage } from './workspaces/welcome-page';
import { WorkspaceData } from './workspaces/workspace-data';
import { WorkspacesPage } from './workspaces/workspaces-page';

const rootRoute = createRootRoute({ notFoundComponent: NotFoundPage });

const outside = { getParentRoute: () => rootRoute };

/** Only an address inside the app, so that a link can't lead elsewhere after signing in. */
const loginSearch = z.object({ back: z.string().startsWith('/w/').optional().catch(undefined) });

const librarySearch = z.object({ shared: z.literal(true).optional().catch(undefined) });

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
      createRoute({ ...insideData, path: 'tickets', component: TicketsPage }),
      createRoute({ ...insideData, path: 'tickets/$ticketKey', component: TicketPage }),
      createRoute({ ...insideData, path: 'time', component: TimePage }),
      createRoute({ ...insideData, path: 'connections', component: ConnectionsPage }),
      createRoute({ ...insideData, path: 'machines', component: MachinesPage }),
      createRoute({ ...insideData, path: 'machines/add', component: AddMachinePage }),
      createRoute({ ...insideData, path: 'machines/$machineId', component: MachinePage }),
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
    ]),
    createRoute({ ...inside, path: 'workspaces', component: WorkspacesPage }),
    createRoute({ ...inside, path: 'sign-in', component: SignInPage }),
  ]),
]);

export const router = createRouter({ routeTree, scrollRestoration: true });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
