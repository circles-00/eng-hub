import type { sharedItemRoutes, workspaceItemRoutes } from '@eng/contracts';

export type ItemRoutes = typeof workspaceItemRoutes | typeof sharedItemRoutes;
