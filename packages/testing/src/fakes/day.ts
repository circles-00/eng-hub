import {
  createWorkflows,
  createWorkspace,
  type OpenIssueTracker,
  saveConnection,
  type WorkspaceContext,
  WorkspaceDamaged,
} from '@eng/core';
import { createFakeClock } from './clock';
import { createFakeRunningTimer, createFakeWorkspaces } from './hub-repositories';
import { createFakeIssueTracker } from './issue-tracker';
import { createJiraWorld } from './jira-world';
import { createFakeWorkspaceContexts } from './workspace-contexts';

/** Workspaces that each have a Jira site of their own, for tests. */
export function setUpDay() {
  const clock = createFakeClock('2026-01-05T09:00:00.000Z');
  const workspaces = createFakeWorkspaces();
  const stored = createFakeWorkspaceContexts(clock);
  /** IDs of the workspaces that can't be opened. */
  const damaged = new Set<string>();
  const contexts: typeof stored = {
    create: stored.create,
    open(id) {
      if (damaged.has(id)) throw new WorkspaceDamaged(id, 'as the test wants');
      return stored.open(id);
    },
  };
  const runningTimer = createFakeRunningTimer();
  const worlds = new Map<string, ReturnType<typeof createJiraWorld>>();

  const openIssueTracker: OpenIssueTracker = ({ address }) => {
    const world = worlds.get(address);
    if (!world) throw new Error(`No Jira world for ${address}`);
    return createFakeIssueTracker(world);
  };

  function connect(context: WorkspaceContext, siteUrl: string) {
    const world = worlds.get(siteUrl) ?? createJiraWorld({ siteUrl });
    worlds.set(siteUrl, world);
    const connection = saveConnection(context, {
      service: 'jira',
      label: new URL(siteUrl).host,
      token: 'jira-secret-token',
      address: siteUrl,
      email: 'sam@acme.com',
    });
    if (!connection.ok) throw new Error(connection.problem.message);
    return { world, connection: connection.value };
  }

  function makeWorkspace(name: string, siteUrl: string) {
    const created = createWorkspace({ workspaces, contexts }, { name, colour: 'cobalt' });
    if (!created.ok) throw new Error(created.problem.message);
    const context = contexts.open(created.value.id);
    return { workspace: created.value, context, ...connect(context, siteUrl) };
  }

  return {
    clock,
    workspaces,
    contexts,
    runningTimer,
    openIssueTracker,
    makeWorkspace,
    connect,
    damaged,
    services: {
      runningTimer,
      workspaces,
      contexts,
      clock,
      openIssueTracker,
      listAgents: () => [],
      listQuestions: () => [],
      workflows: createWorkflows(clock),
    },
  };
}
