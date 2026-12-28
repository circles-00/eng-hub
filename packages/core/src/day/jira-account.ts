import type { IssueTracker, IssueTrackerProblem, OpenIssueTracker } from '../ports/issue-tracker';
import type { StoredConnection, WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

export interface JiraConnectionInfo {
  connection: StoredConnection & { address: string; email: string };
  site: string;
}

export function listJiraConnections(workspace: WorkspaceContext): JiraConnectionInfo[] {
  return workspace.connections
    .list()
    .filter(
      (connection): connection is StoredConnection & { address: string; email: string } =>
        connection.service === 'jira' && Boolean(connection.address) && Boolean(connection.email),
    )
    .map((connection) => ({
      connection,
      site: siteHostOf(connection.address),
    }));
}

/** The connection to a site, also when the user removed it and connected the site again. */
export function connectionAt(
  workspace: WorkspaceContext,
  site: { connectionId: string; address: string },
): StoredConnection | undefined {
  const all = listJiraConnections(workspace).map(({ connection }) => connection);
  return (
    all.find(({ id }) => id === site.connectionId) ??
    all.find(({ address }) => address === site.address)
  );
}

export function openJiraAccount(
  { connections, secrets }: WorkspaceContext,
  openIssueTracker: OpenIssueTracker,
  connectionId: string,
): Result<{ tracker: IssueTracker; site: string; address: string; label: string }> {
  const connection = connections.find(connectionId);
  if (!connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }
  if (connection.service !== 'jira') {
    return refused('invalid', 'This connection is not to Jira.');
  }
  if (!connection.address || !connection.email) {
    return refused('invalid', 'This Jira connection is missing its site address or account email.');
  }
  const reading = secrets.read(connectionId);
  if (!reading.ok) {
    return refused(
      'unavailable',
      'The Jira token can’t be read any more. Replace it in Connections.',
    );
  }
  return done({
    tracker: openIssueTracker({
      address: connection.address,
      email: connection.email,
      token: reading.secret,
    }),
    site: siteHostOf(connection.address),
    address: connection.address,
    label: connection.label,
  });
}

export function fromIssueTracker({ kind, message }: IssueTrackerProblem) {
  if (kind === 'not_found') return refused('not_found', message);
  return refused(kind === 'refused' ? 'conflict' : 'unavailable', message);
}

export function siteHostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}
