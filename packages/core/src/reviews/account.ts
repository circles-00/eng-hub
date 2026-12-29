import type { ForgeName } from '@eng/contracts';
import { fromIssueTracker, openJiraAccount } from '../day/jira-account';
import { fromRedmine, openRedmineAccount } from '../day/redmine';
import type { Clock } from '../ports/clock';
import type { Forge, ForgeProblem, OpenForge } from '../ports/forge';
import type { OpenIssueTracker } from '../ports/issue-tracker';
import type { OpenRedmine } from '../ports/redmine';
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

/** Whether asking the forge for something else would fail in the same way. */
export function isForEveryRequest({ kind }: ForgeProblem): boolean {
  return kind === 'token_refused' || kind === 'rate_limited' || kind === 'unreachable';
}

export function fromForge({ kind, message }: ForgeProblem) {
  if (kind === 'not_found') return refused('not_found', message);
  return refused(kind === 'refused' ? 'conflict' : 'unavailable', message);
}

/** Asks the service who the token belongs to, and remembers the answer. */
export async function checkConnection(
  workspace: WorkspaceContext,
  openForge: OpenForge,
  connectionId: string,
  clock: Clock,
  openIssueTracker?: OpenIssueTracker,
  openRedmine?: OpenRedmine,
): Promise<Result<{ account: string }>> {
  const tokenNow = () => {
    const reading = workspace.secrets.read(connectionId);
    return reading.ok ? reading.secret : undefined;
  };
  const checked = tokenNow();
  const answer = await askWho(workspace, openForge, connectionId, openIssueTracker, openRedmine);
  // The token may have been replaced or removed in the meantime, and this says nothing of a new one.
  if (checked !== undefined && checked === tokenNow()) {
    workspace.connections.saveCheck(connectionId, {
      at: clock.now().toISOString(),
      account: answer.ok ? answer.value.account : null,
    });
  }
  return answer;
}

async function askWho(
  workspace: WorkspaceContext,
  openForge: OpenForge,
  connectionId: string,
  openIssueTracker?: OpenIssueTracker,
  openRedmine?: OpenRedmine,
): Promise<Result<{ account: string }>> {
  const connection = workspace.connections.find(connectionId);
  if (!connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }
  if (connection.service === 'redmine') {
    if (!openRedmine) {
      return refused('unavailable', 'Redmine checks are not configured on this hub.');
    }
    const redmine = openRedmineAccount(workspace, openRedmine, connectionId);
    if (!redmine.ok) return redmine;
    const who = await redmine.value.client.whoAmI();
    return who.ok
      ? done({
          account: who.value.login
            ? `${who.value.displayName} (${who.value.login})`
            : who.value.displayName,
        })
      : fromRedmine(who.problem);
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
