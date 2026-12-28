import type { ProjectWorkflow } from '@eng/contracts';
import type { Clock } from '../ports/clock';
import type { IssueTracker, TrackerWorkflow } from '../ports/issue-tracker';
import type { WorkspaceContext } from '../ports/workspace-context';

const freshMs = 60 * 60_000;
const retryMs = 60_000;

interface Known {
  workflow: TrackerWorkflow | undefined;
  /** When to ask again. */
  staleAt: number;
  reading: Promise<void> | undefined;
}

export type Workflows = ReturnType<typeof createWorkflows>;

/**
 * Remembers how each project works, which takes several requests to read and rarely changes. An old
 * answer is used while a new one is read, and a slow first one holds the tickets up only briefly.
 */
export function createWorkflows(clock: Clock, patienceMs = 3_000) {
  const remembered = new WeakMap<WorkspaceContext, Map<string, Known>>();

  function knownIn(workspace: WorkspaceContext, id: string): Known {
    const all = remembered.get(workspace) ?? new Map<string, Known>();
    remembered.set(workspace, all);
    const known = all.get(id) ?? { workflow: undefined, staleAt: 0, reading: undefined };
    all.set(id, known);
    return known;
  }

  async function refresh(known: Known, tracker: IssueTracker, projectKey: string): Promise<void> {
    try {
      const answer = await tracker.readWorkflow(projectKey);
      if (answer.ok) known.workflow = answer.value;
      known.staleAt = clock.now().getTime() + (answer.ok ? freshMs : retryMs);
    } finally {
      known.reading = undefined;
    }
  }

  return {
    async read(
      workspace: WorkspaceContext,
      connectionId: string,
      tracker: IssueTracker,
      projectKey: string,
    ): Promise<ProjectWorkflow> {
      const known = knownIn(workspace, `${connectionId}/${projectKey}`);
      if (clock.now().getTime() >= known.staleAt) {
        known.reading ??= refresh(known, tracker, projectKey);
      }
      if (!known.workflow && known.reading) await settledWithin(known.reading, patienceMs);
      return { projectKey, ...(known.workflow ?? { statuses: [], hasSprints: null }) };
    },
  };
}

async function settledWithin(work: Promise<void>, ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, ms);
  await Promise.race([work, promise]);
  clearTimeout(timer);
}
