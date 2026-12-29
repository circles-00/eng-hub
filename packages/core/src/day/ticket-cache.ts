import type { TrackerTicket } from '../ports/issue-tracker';
import type { WorkspaceContext } from '../ports/workspace-context';

export interface CachedJiraTicket {
  key: string;
  summary: string;
  issueType: string | null;
  status: string;
  updatedAt: string;
}

interface WorkspaceTicketCache {
  byConnectionKey: Map<string, CachedJiraTicket>;
  byKey: Map<string, CachedJiraTicket>;
  assignedFetchedAt: Map<string, number>;
}

const assignedFreshMs = 5 * 60_000;
const caches = new WeakMap<WorkspaceContext, WorkspaceTicketCache>();

function cacheOf(workspace: WorkspaceContext): WorkspaceTicketCache {
  let cache = caches.get(workspace);
  if (!cache) {
    cache = {
      byConnectionKey: new Map(),
      byKey: new Map(),
      assignedFetchedAt: new Map(),
    };
    caches.set(workspace, cache);
  }
  return cache;
}

function toCached(ticket: TrackerTicket): CachedJiraTicket {
  return {
    key: ticket.key.trim().toUpperCase(),
    summary: ticket.summary,
    issueType: ticket.issueType,
    status: ticket.status,
    updatedAt: ticket.updatedAt,
  };
}

export function rememberJiraTicket(
  workspace: WorkspaceContext,
  connectionId: string,
  ticket: TrackerTicket,
): void {
  const cache = cacheOf(workspace);
  const entry = toCached(ticket);
  cache.byConnectionKey.set(`${connectionId}:${entry.key}`, entry);
  cache.byKey.set(entry.key, entry);
}

export function rememberJiraTickets(
  workspace: WorkspaceContext,
  connectionId: string,
  tickets: readonly TrackerTicket[],
  options?: { fromAssignedList?: boolean; nowMs?: number },
): void {
  const cache = cacheOf(workspace);
  for (const ticket of tickets) {
    const entry = toCached(ticket);
    cache.byConnectionKey.set(`${connectionId}:${entry.key}`, entry);
    cache.byKey.set(entry.key, entry);
  }
  if (options?.fromAssignedList && options.nowMs !== undefined) {
    cache.assignedFetchedAt.set(connectionId, options.nowMs);
  }
}

export function findCachedJiraTicket(
  workspace: WorkspaceContext,
  rawKey: string,
  connectionId?: string | undefined,
): CachedJiraTicket | null {
  const cache = caches.get(workspace);
  if (!cache) return null;
  const key = rawKey.trim().toUpperCase();
  if (connectionId) {
    const exact = cache.byConnectionKey.get(`${connectionId}:${key}`);
    if (exact) return exact;
  }
  return cache.byKey.get(key) ?? null;
}

export function isAssignedListFresh(
  workspace: WorkspaceContext,
  connectionId: string,
  nowMs: number,
): boolean {
  const fetchedAt = caches.get(workspace)?.assignedFetchedAt.get(connectionId);
  return fetchedAt !== undefined && nowMs - fetchedAt < assignedFreshMs;
}
