import { createHash, randomBytes } from 'node:crypto';
import type { McpConnection } from '@eng/contracts';
import { newId } from '../new-id';
import { plainLine } from '../plain-text';
import type { Clock } from '../ports/clock';
import type { WorkspaceRepository } from '../ports/hub-repositories';
import type { StoredMcpConnection } from '../ports/records';
import type { WorkspaceContext, WorkspaceContexts } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { openWorkspace } from '../workspace/workspaces';

const usedEveryMs = 60_000;

const toMcpConnection = ({
  tokenHash: _,
  agentId: __,
  ...connection
}: StoredMcpConnection): McpConnection => connection;

/** Those that the user made. */
export function listMcpConnections({ mcpConnections }: WorkspaceContext): McpConnection[] {
  return mcpConnections
    .list()
    .filter(({ agentId }) => agentId === null)
    .map(toMcpConnection);
}

/** Gives the token this once. The hub keeps only its hash. */
export function addMcpConnection(
  workspace: WorkspaceContext,
  clock: Clock,
  wanted: string,
): Result<{ connection: McpConnection; token: string }> {
  const name = plainLine(wanted);
  if (name === '') return refused('invalid', 'Enter a name.');
  const isTaken = listMcpConnections(workspace).some(
    (other) => other.name.toLowerCase() === name.toLowerCase(),
  );
  if (isTaken) return refused('conflict', `There already is one called ${name}.`);
  const { token, connection } = newConnection(workspace, clock, { name, agentId: null });
  workspace.atomically(() => {
    workspace.mcpConnections.save(connection);
    workspace.audit.record('terminal_connected', name);
  });
  return done({ connection: toMcpConnection(connection), token });
}

export function removeMcpConnection(
  workspace: WorkspaceContext,
  id: string,
): Result<{ done: true }> {
  const connection = listMcpConnections(workspace).find((each) => each.id === id);
  if (!connection) return refused('not_found', 'This was already revoked.');
  workspace.atomically(() => {
    workspace.mcpConnections.remove(id);
    workspace.audit.record('terminal_revoked', connection.name);
  });
  return done({ done: true });
}

/** A new token for an agent that is about to start. Any that it had before stops working. */
export function renewAgentToken(
  workspace: WorkspaceContext,
  clock: Clock,
  agent: { id: string; title: string },
): string {
  const { token, connection } = newConnection(workspace, clock, {
    name: agent.title,
    agentId: agent.id,
  });
  workspace.atomically(() => {
    forgetAgentToken(workspace, agent.id);
    workspace.mcpConnections.save(connection);
  });
  return token;
}

export function forgetAgentToken({ mcpConnections }: WorkspaceContext, agentId: string): void {
  for (const connection of mcpConnections.list()) {
    if (connection.agentId === agentId) mcpConnections.remove(connection.id);
  }
}

/** It names its workspace, so that no other's data has to be opened to find out whose it is. */
function newConnection(
  { id }: WorkspaceContext,
  clock: Clock,
  { name, agentId }: Pick<StoredMcpConnection, 'name' | 'agentId'>,
): { token: string; connection: StoredMcpConnection } {
  const token = `eng_${id}_${randomBytes(32).toString('base64url')}`;
  const createdAt = clock.now().toISOString();
  return {
    token,
    connection: {
      ...{ id: newId(), name: plainLine(name), agentId, createdAt },
      ...{ lastUsedAt: null, tokenHash: hashOf(token) },
    },
  };
}

export interface McpAccess {
  connectionId: string;
  /** Set when an agent of the hub uses it. */
  agentId: string | null;
  workspace: WorkspaceContext;
  /** Then it can only be read. */
  archived: boolean;
  /** Who uses it, for the audit log. */
  name: string;
}

/**
 * What a token opens, or undefined for one that is wrong, revoked, or of an agent that has ended.
 * Nothing says which of these it was, nor whether the workspace it names exists.
 */
export function openMcpAccess(
  {
    workspaces,
    contexts,
    clock,
  }: { workspaces: WorkspaceRepository; contexts: WorkspaceContexts; clock: Clock },
  token: string,
): McpAccess | undefined {
  const workspaceId = /^eng_([a-z0-9]+)_[\w-]{43}$/.exec(token)?.[1];
  const stored = workspaces.find(workspaceId ?? '');
  if (!stored) return undefined;
  const opened = openWorkspace(contexts, stored.id);
  if (!opened.ok) return undefined;
  const workspace = opened.value;
  const tokenHash = hashOf(token);
  const connection = workspace.mcpConnections.list().find((each) => each.tokenHash === tokenHash);
  if (!connection) return undefined;
  const { id: connectionId, agentId, name, lastUsedAt } = connection;
  if (agentId !== null && !isAtWork(workspace, agentId)) return undefined;

  const now = clock.now();
  // Not on every call, to spare the disk.
  if (!lastUsedAt || now.getTime() - Date.parse(lastUsedAt) >= usedEveryMs) {
    workspace.mcpConnections.save({ ...connection, lastUsedAt: now.toISOString() });
  }
  return {
    ...{ workspace, connectionId, agentId, archived: stored.archived },
    name: agentId ? `Agent ${name}` : name,
  };
}

export function isAtWork({ agents }: WorkspaceContext, agentId: string): boolean {
  const agent = agents.find(agentId);
  return agent !== undefined && agent.phase !== 'stopped';
}

function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
