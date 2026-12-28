import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { HubStatusPage } from './hub-status/hub-status-page';
import { NotFoundPage } from './not-found-page';

const rootRoute = createRootRoute({ notFoundComponent: NotFoundPage });

const hubStatusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HubStatusPage,
});

export const router = createRouter({ routeTree: rootRoute.addChildren([hubStatusRoute]) });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
