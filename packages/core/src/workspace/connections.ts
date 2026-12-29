import type { Connection, ConnectionService } from '@eng/contracts';
import { newId } from '../new-id';
import { plainLine } from '../plain-text';
import type { StoredConnection, WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { hasUnsent, removeChange } from '../reviews/change-state';

export function listConnections({ connections, secrets }: WorkspaceContext): Connection[] {
  return connections.list().map((connection) => ({
    ...connection,
    status: secrets.read(connection.id).ok ? statusOf(connection) : 'unreadable',
  }));
}

function statusOf({ lastCheck }: StoredConnection): Connection['status'] {
  if (!lastCheck) return 'not_checked';
  return lastCheck.account === null ? 'failed' : 'works';
}

export function saveConnection(
  workspace: WorkspaceContext,
  {
    token,
    service,
    label: wanted,
    address,
    email,
  }: Pick<StoredConnection, 'service' | 'label'> & {
    token: string;
    address?: string | undefined;
    email?: string | undefined;
  },
): Result<Connection> {
  const place = checkPlace({ service, address, email });
  if (!place.ok) return place;
  const label = plainLine(wanted);
  if (!label) return refused('invalid', 'Enter a label.');
  if (label.includes(token) || email?.includes(token)) return labelRepeatsToken();
  const connection: StoredConnection = {
    id: newId(),
    service,
    label,
    address: address ?? null,
    email: email ?? null,
    lastCheck: null,
  };
  workspace.atomically(() => {
    workspace.connections.add(connection);
    workspace.secrets.save(connection.id, token);
    workspace.audit.record('connection_saved', label);
  });
  return done({ ...connection, status: 'not_checked' });
}

/** Where a connection leads. Its token goes there. */
export function checkPlace({
  service,
  address,
  email,
}: {
  service: ConnectionService;
  address?: string | null | undefined;
  email?: string | null | undefined;
}): Result<void> {
  if (service === 'jira') {
    if (!address) return refused('invalid', 'Enter the Jira site address.');
    if (!email) return refused('invalid', 'Enter the email address of the Jira account.');
  } else if (service === 'redmine') {
    if (!address) return refused('invalid', 'Enter the Redmine site address.');
    if (email) return refused('invalid', 'Only a Jira connection has an account email.');
  } else {
    if (email) return refused('invalid', 'Only a Jira connection has an account email.');
    if (address && service !== 'gitlab') {
      return refused('invalid', 'Only a self-hosted GitLab, Jira or Redmine has an address.');
    }
  }
  return done(undefined);
}

export function replaceToken(
  workspace: WorkspaceContext,
  id: string,
  token: string,
): Result<Connection> {
  const connection = workspace.connections.find(id);
  if (!connection) return noSuchConnection();
  if (connection.label.includes(token)) return labelRepeatsToken();
  workspace.atomically(() => {
    workspace.secrets.save(id, token);
    workspace.connections.saveCheck(id, null);
    workspace.audit.record('connection_replaced', connection.label);
  });
  return done({ ...connection, lastCheck: null, status: 'not_checked' });
}

export function removeConnection(workspace: WorkspaceContext, id: string): Result<{ done: true }> {
  const connection = workspace.connections.find(id);
  if (!connection) return noSuchConnection();
  if (workspace.projects.list().some(({ connectionId }) => connectionId === id)) {
    return refused('conflict', 'Projects use this connection. Remove them first.');
  }
  const changes = workspace.changes.list().filter(({ connectionId }) => connectionId === id);
  if (changes.some(({ id: changeId }) => hasUnsent(workspace, changeId))) {
    return refused('conflict', 'Reviews from this connection have comments that are not posted.');
  }
  workspace.atomically(() => {
    for (const change of changes) removeChange(workspace, change.id);
    workspace.changeLists.remove(id);
    workspace.redmineSettings.remove(id);
    for (const link of workspace.redmineLinks.list()) {
      if (link.connectionId === id) workspace.redmineLinks.remove(link.id);
    }
    workspace.connections.remove(id);
    workspace.secrets.remove(id);
    workspace.audit.record('connection_removed', connection.label);
  });
  return done({ done: true });
}

// Labels are shown and logged, so a token pasted into the wrong box must not become one.
function labelRepeatsToken() {
  return refused('invalid', 'The label contains the token. Choose another label.');
}

function noSuchConnection() {
  return refused('not_found', 'This connection does not exist in this workspace.');
}
