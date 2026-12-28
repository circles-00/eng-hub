import { listAuditRoute } from '@eng/contracts';
import { done } from '@eng/core';
import { workspaceRoute } from './workspace-route';

const pageSize = 50;

export const auditRoutes = [
  workspaceRoute(listAuditRoute, (workspace, { query }) =>
    done(workspace.audit.page({ before: query.before, size: pageSize })),
  ),
];
