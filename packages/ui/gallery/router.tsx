import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { Catalogue } from './catalogue/catalogue';
import { AgentsPage } from './pages/agents';
import { ReviewPage } from './pages/review';
import { ReviewsPage } from './pages/reviews';
import { SubmitPage } from './pages/submit';
import { TicketPage } from './pages/ticket';
import { TicketsPage } from './pages/tickets';
import { TodayPage } from './pages/today';
import { Shell } from './shell';
import { SampleState } from './state';

const rootRoute = createRootRoute({
  component: () => (
    <SampleState>
      <Outlet />
    </SampleState>
  ),
});

const startRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/$workspace/today', params: { workspace: 'northwind' } });
  },
});

const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/$workspace',
  component: Shell,
});

const parent = { getParentRoute: () => workspaceRoute };

const pages = [
  createRoute({ ...parent, path: 'today', component: TodayPage }),
  createRoute({ ...parent, path: 'reviews', component: ReviewsPage }),
  createRoute({ ...parent, path: 'reviews/$change', component: ReviewPage }),
  createRoute({ ...parent, path: 'reviews/$change/submit', component: SubmitPage }),
  createRoute({ ...parent, path: 'agents', component: AgentsPage }),
  createRoute({ ...parent, path: 'tickets', component: TicketsPage }),
  createRoute({ ...parent, path: 'tickets/$ticket', component: TicketPage }),
  createRoute({ ...parent, path: 'components', component: Catalogue }),
  createRoute({ ...parent, path: 'components/$page', component: Catalogue }),
] as const;

export const router = createRouter({
  routeTree: rootRoute.addChildren([startRoute, workspaceRoute.addChildren(pages)]),
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
