import type { ForgeName } from '@eng/contracts';
import { fromIssueTracker, openJiraAccount } from '../day/jira-account';
import type { Forge, ForgeProblem, OpenForge } from '../ports/forge';
import type { OpenIssueTracker } from '../ports/issue-tracker';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

/** The forge behind one of the workspace's connections. */
export function openAccount(
  { connections, secrets }: WorkspaceContext,
  openForge: OpenForge,
  connectionId: string,
): Result<Forge> {
  const connection = connections.find(connectionId);
  if (!connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }
  const { service, address } = connection;
  if (!isForge(service)) {
    return refused('invalid', 'This connection is not to GitHub or GitLab.');
  }
  const reading = secrets.read(connectionId);
  if (!reading.ok) {
    return refused('unavailable', 'The token can’t be read any more. Replace it in Settings.');
  }
  return done(openForge({ service, address, token: reading.secret }));
}

export function isForge(service: string): service is ForgeName {
  return service === 'github' || service === 'gitlab';
}

export function fromForge({ kind, message }: ForgeProblem) {
  if (kind === 'not_found') return refused('not_found', message);
  return refused(kind === 'refused' ? 'conflict' : 'unavailable', message);
}

export async function checkConnection(
  workspace: WorkspaceContext,
  openForge: OpenForge,
  connectionId: string,
  openIssueTracker?: OpenIssueTracker,
): Promise<Result<{ account: string }>> {
  const connection = workspace.connections.find(connectionId);
  if (!connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }
  if (connection.service === 'jira') {
    if (!openIssueTracker) {
      return refused('unavailable', 'Jira checks are not configured on this hub.');
    }
    const jira = openJiraAccount(workspace, openIssueTracker, connectionId);
    if (!jira.ok) return jira;
    const who = await jira.value.tracker.whoAmI();
    return who.ok
      ? done({
          account: who.value.email
            ? `${who.value.displayName} (${who.value.email})`
            : who.value.displayName,
        })
      : fromIssueTracker(who.problem);
  }
  const forge = openAccount(workspace, openForge, connectionId);
  if (!forge.ok) return forge;
  const account = await forge.value.whoAmI();
  return account.ok ? done({ account: account.value }) : fromForge(account.problem);
}
