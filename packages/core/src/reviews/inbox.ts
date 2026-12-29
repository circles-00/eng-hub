import { isDeepStrictEqual } from 'node:util';
import type { Change, ChangeListName, ChangeLists } from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { ForgeChange, ForgeProblem, ForgeResult, OpenForge } from '../ports/forge';
import type { StoredChange, StoredLists } from '../ports/records';
import type { StoredConnection, WorkspaceContext } from '../ports/workspace-context';
import { isForEveryRequest, isForge, openAccount } from './account';
import { hasUnsent, isHidden, keepConflicts, removeChange, toChange } from './change-state';
import { refreshFeedback } from './feedback';

const freshForMs = 60_000;
/** How old they may get when nobody asks for them. */
const backgroundFreshForMs = 5 * 60_000;
const keepClosedForMs = 30 * 24 * 60 * 60_000;

interface Reading {
  list: ChangeListName;
  /** Asks the forges now, instead of once a minute at most. */
  isUrgent: boolean;
  /** Doesn't ask them at all. */
  isSaved?: boolean;
}

export type ReviewInbox = ReturnType<typeof createReviewInbox>;

/** The lists of changes. They are read from the forges when asked for, and kept in between. */
export function createReviewInbox({ openForge, clock }: { openForge: OpenForge; clock: Clock }) {
  /** What is being read now, so that two open tabs don't ask twice. */
  const reading = new WeakMap<WorkspaceContext, Map<string, Promise<void>>>();

  function runningIn(workspace: WorkspaceContext) {
    const running = reading.get(workspace) ?? new Map<string, Promise<void>>();
    reading.set(workspace, running);
    return running;
  }

  async function readFeedbackOnce(
    workspace: WorkspaceContext,
    id: string,
    wanted: { isUrgent: boolean; isWatched: boolean },
  ) {
    const running = runningIn(workspace);
    const key = `feedback of ${id}`;
    const work =
      running.get(key) ??
      refreshFeedback(workspace, { openForge, clock }, id, wanted).finally(() =>
        running.delete(key),
      );
    running.set(key, work);
    return work;
  }

  async function refresh(
    workspace: WorkspaceContext,
    connection: StoredConnection,
    isUrgent: boolean,
    freshFor = freshForMs,
  ) {
    const running = runningIn(workspace);
    const already = running.get(connection.id);
    if (already) return already;
    if (!isDue(workspace.changeLists.find(connection.id), isUrgent, freshFor)) return;
    const work = readLists(workspace, connection).finally(() => running.delete(connection.id));
    running.set(connection.id, work);
    return work;
  }

  function isDue(lists: StoredLists | undefined, isUrgent: boolean, freshFor: number): boolean {
    if (!lists) return true;
    const now = clock.now().getTime();
    const retryAt = lists.problem?.retryAt;
    if (retryAt && Date.parse(retryAt) > now) return false;
    return isUrgent || now - Date.parse(lists.triedAt) >= freshFor;
  }

  async function readLists(workspace: WorkspaceContext, connection: StoredConnection) {
    const account = openAccount(workspace, openForge, connection.id);
    const problems: ForgeProblem[] = [];
    const found = new Map<string, ForgeChange>();
    /** Gives the keys of the changes, or undefined when they could not be read. */
    const keep = (result: ForgeResult<ForgeChange[]>) => {
      if (result.ok) return result.value.map((change) => addTo(found, change));
      problems.push(result.problem);
      return undefined;
    };

    const own = workspace.projects
      .list()
      .filter(({ connectionId }) => connectionId === connection.id);
    let toReview: string[] | undefined;
    let mine: string[] | undefined;
    const open = new Map<string, string[] | undefined>();
    if (account.ok) {
      const forge = account.value;
      // First, because it knows best when a review was requested.
      toReview = keep(await forge.listToReview());
      if (!problems.some(isForEveryRequest)) {
        mine = keep(await forge.listMine());
        for (const { id, repository } of own) open.set(id, keep(await forge.listOpen(repository)));
      }
    } else {
      problems.push({ kind: 'token_refused', message: account.problem.message });
    }

    // The connection may have been removed meanwhile.
    if (!workspace.connections.find(connection.id)) return;
    workspace.atomically(() => {
      const ids = saveChanges(workspace, connection.id, found);
      const idsOf = (keys: string[]) => keys.flatMap((key) => ids.get(key) ?? []);
      // A project's list also has the changes that wait on one of the user's approval groups.
      const waiting = [...found].flatMap(([key, { request, mine }]) =>
        request && !mine ? [key] : [],
      );
      const before = workspace.changeLists.find(connection.id);
      const now = clock.now().toISOString();
      const [problem = null] = problems;
      const lists: StoredLists = {
        id: connection.id,
        triedAt: now,
        completeAt: problem ? (before?.completeAt ?? null) : now,
        problem,
        toReview: toReview
          ? idsOf([...new Set([...toReview, ...waiting])])
          : (before?.toReview ?? []),
        mine: mine ? idsOf(mine) : (before?.mine ?? []),
        open: Object.fromEntries(
          own.map(({ id }) => {
            const keys = open.get(id);
            return [id, keys ? idsOf(keys) : (before?.open[id] ?? [])];
          }),
        ),
      };
      workspace.changeLists.save(lists);
      if (!problem) forgetClosed(workspace, lists, now);
    });
  }

  return {
    async read(
      workspace: WorkspaceContext,
      { list, isUrgent, isSaved = false }: Reading,
    ): Promise<ChangeLists> {
      if (isSaved) return showLists(workspace, list);
      const connections = workspace.connections.list().filter(({ service }) => isForge(service));
      await Promise.all(
        connections.map(async (each) => {
          await refresh(workspace, each, isUrgent);
          if (list === 'mine') {
            await readFeedbackOnce(workspace, each.id, { isUrgent, isWatched: true });
          }
        }),
      );
      return showLists(workspace, list);
    },

    /** Reads the lists and what reviewers said on the user's own changes, for Today. */
    async refresh(workspace: WorkspaceContext, { isUrgent }: Pick<Reading, 'isUrgent'>) {
      const connections = workspace.connections.list().filter(({ service }) => isForge(service));
      await Promise.all(
        connections.map(async (connection) => {
          await refresh(workspace, connection, isUrgent, backgroundFreshForMs);
          await readFeedbackOnce(workspace, connection.id, { isUrgent, isWatched: false });
        }),
      );
    },
  };
}

const keyOf = ({ repository, number }: ForgeChange) => `${repository}#${number}`;

/** A change can be in several lists, and each may know about another group that was asked. */
function addTo(found: Map<string, ForgeChange>, change: ForgeChange): string {
  const key = keyOf(change);
  const known = found.get(key);
  const request = known?.request ?? change.request;
  const groups = [...(known?.request?.groups ?? []), ...(change.request?.groups ?? [])];
  found.set(key, {
    ...(known ?? change),
    request: request && { at: request.at, groups: [...new Set(groups)] },
  });
  return key;
}

/** Gives the hub's ID of each change, by its key. */
function saveChanges(
  { changes }: WorkspaceContext,
  connectionId: string,
  found: Map<string, ForgeChange>,
): Map<string, string> {
  const known = new Map(
    changes
      .list()
      .filter((change) => change.connectionId === connectionId)
      .map((change) => [keyOf(change.listed), change]),
  );
  const ids = new Map<string, string>();
  for (const [key, listed] of found) {
    const before = known.get(key);
    const after: StoredChange = {
      id: newId(),
      connectionId,
      hidden: null,
      looked: null,
      reviewedCommit: null,
      ...before,
      listed: keepConflicts(listed, before?.listed),
    };
    if (!isDeepStrictEqual(before, after)) changes.save(after);
    ids.set(key, after.id);
  }
  return ids;
}

/** Lets go of what was kept about changes that are no longer open, except the user's own words. */
function forgetClosed(workspace: WorkspaceContext, lists: StoredLists, now: string): void {
  const { changes, diffs } = workspace;
  const open = new Set([...lists.toReview, ...lists.mine, ...Object.values(lists.open).flat()]);
  for (const { id, connectionId, listed } of changes.list()) {
    if (connectionId !== lists.id || open.has(id) || hasUnsent(workspace, id)) continue;
    for (const { id: diffId } of diffs.listFor(id)) diffs.remove(diffId);
    const isOld = Date.parse(now) - Date.parse(listed.updatedAt) > keepClosedForMs;
    if (isOld) removeChange(workspace, id);
  }
}

function showLists(workspace: WorkspaceContext, list: ChangeListName): ChangeLists {
  const lists = workspace.changeLists.list();
  const members = {
    to_review: new Set(lists.flatMap(({ toReview }) => toReview)),
    mine: new Set(lists.flatMap(({ mine }) => mine)),
    open: new Set(lists.flatMap(({ open }) => Object.values(open).flat())),
  };
  const listed = workspace.changes
    .list()
    .filter(({ id }) => Object.values(members).some((ids) => ids.has(id)));
  const hidden = listed.filter(isHidden);
  const visible = listed.filter((change) => !isHidden(change));
  const shown = {
    to_review: visible.filter(({ id }) => members.to_review.has(id)),
    mine: visible.filter(({ id }) => members.mine.has(id)),
    open: visible.filter(({ id }) => members.open.has(id)),
    hidden,
  };
  const toReview = shown.to_review.map((change) => toChange(workspace, change));
  const isWaitingForUser = ({ review }: Change) => review === 'new' || review === 'updated';
  return {
    groups: groupByRepository(workspace, shown[list]),
    counts: {
      to_review: shown.to_review.length,
      mine: shown.mine.length,
      open: shown.open.length,
      hidden: hidden.length,
      needsYou: toReview.filter(isWaitingForUser).length,
    },
    sources: workspace.connections.list().flatMap(({ id, label, service }) => {
      if (!isForge(service)) return [];
      const read = lists.find((candidate) => candidate.id === id);
      return {
        connectionId: id,
        label,
        service,
        updatedAt: read?.completeAt ?? null,
        problem: read?.problem?.message ?? null,
        retryAt: read?.problem?.retryAt ?? null,
      };
    }),
  };
}

function groupByRepository(
  workspace: WorkspaceContext,
  stored: StoredChange[],
): ChangeLists['groups'] {
  const projects = workspace.projects.list();
  const groups = new Map<string, ChangeLists['groups'][number]>();
  for (const { change, connectionId } of stored
    .map((each) => ({ change: toChange(workspace, each), connectionId: each.connectionId }))
    .sort((a, b) => b.change.createdAt.localeCompare(a.change.createdAt))) {
    const { repository, service } = change;
    const key = `${connectionId} ${repository}`;
    const project = projects.find(
      (each) => each.connectionId === connectionId && each.repository === repository,
    );
    const group = groups.get(key) ?? {
      connectionId,
      service,
      repository,
      projectId: project?.id ?? null,
      changes: [],
    };
    group.changes.push(change);
    groups.set(key, group);
  }
  return [...groups.values()];
}
