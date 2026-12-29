import type { LiveEvent, UserQuestion } from '@eng/contracts';
import { newId } from '../new-id';
import { plainLine, plainText } from '../plain-text';
import type { Clock } from '../ports/clock';
import type { StoredUserQuestion } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { isAtWork, type McpAccess } from './connections';

/** More than this would let a runaway agent flood the phone. */
const mostOpen = 3;
const dayMs = 86_400_000;
/** How long an answer is kept for whoever asked to come back for it. */
const keptMs = 7 * dayMs;

/** Who asks. An agent stays the same one when it gets another connection. */
export type Asker = Pick<McpAccess, 'connectionId' | 'agentId' | 'name'>;

export type QuestionState = Pick<StoredUserQuestion, 'id' | 'text' | 'state' | 'answer'>;

interface Services {
  clock: Clock;
  publish: (workspaceId: string, event: LiveEvent) => void;
}

export type UserQuestions = ReturnType<typeof createUserQuestions>;

/**
 * What agents and terminals ask the user through the hub's tools. A question is a record, so it
 * outlives the call that waits for its answer, and a restart of the hub.
 */
export function createUserQuestions({ clock, publish }: Services) {
  /** Wakes the calls that wait in a workspace, to look again. */
  const waiting = new Map<string, Set<() => void>>();
  /** How many calls wait for the answer to a question. */
  const waitsFor = new Map<string, number>();

  const ageOf = ({ askedAt }: StoredUserQuestion) => clock.now().getTime() - Date.parse(askedAt);

  function isOpen(workspace: WorkspaceContext, question: StoredUserQuestion): boolean {
    const { state, agentId, connectionId } = question;
    if (state !== 'open' || ageOf(question) >= dayMs) return false;
    return agentId === null
      ? workspace.mcpConnections.find(connectionId) !== undefined
      : isAtWork(workspace, agentId);
  }

  const listOpen = (workspace: WorkspaceContext) =>
    workspace.userQuestions.list().filter((question) => isOpen(workspace, question));

  const list = (workspace: WorkspaceContext): UserQuestion[] =>
    listOpen(workspace).map(toUserQuestion);

  const toUserQuestion = (question: StoredUserQuestion): UserQuestion => {
    const { id, askedBy, agentId, text, choices, askedAt } = question;
    return { id, askedBy, agentId, text, choices, askedAt, isWaitedFor: waitsFor.has(id) };
  };

  function changed(workspace: WorkspaceContext, asked: StoredUserQuestion | null = null): void {
    publish(workspace.id, {
      type: 'user_questions',
      questions: list(workspace),
      asked: asked && toUserQuestion(asked),
    });
    for (const wake of waiting.get(workspace.id) ?? []) wake();
  }

  function settle(
    workspace: WorkspaceContext,
    id: string,
    result: Pick<StoredUserQuestion, 'state' | 'answer'>,
  ): Result<{ done: true }> {
    const question = workspace.userQuestions.find(id);
    if (!question) return noSuchQuestion();
    if (!isOpen(workspace, question)) {
      return refused('conflict', 'This question is no longer open, so nothing was sent.');
    }
    workspace.atomically(() => {
      workspace.userQuestions.save({ ...question, ...result });
      const action = result.state === 'answered' ? 'question_answered' : 'question_dismissed';
      workspace.audit.record(action, question.askedBy);
    });
    changed(workspace);
    return done({ done: true });
  }

  /** Those of one asker, also when it has another connection by now. */
  const askedBy = (workspace: WorkspaceContext, { agentId, connectionId }: Asker) =>
    workspace.userQuestions
      .list()
      .filter((each) =>
        agentId === null ? each.connectionId === connectionId : each.agentId === agentId,
      );

  function describe(workspace: WorkspaceContext, question: StoredUserQuestion): QuestionState {
    const { id, text, state, answer } = question;
    const isOver = state === 'open' && !isOpen(workspace, question);
    return { id, text, state: isOver ? 'ended' : state, answer };
  }

  /** Resolves when something changed in the workspace, the time is up, or nobody listens. */
  function change({ id }: WorkspaceContext, ms: number, signal: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const all = waiting.get(id) ?? new Set();
    const wake = () => resolve();
    waiting.set(id, all.add(wake));
    const timer = setTimeout(wake, ms);
    signal.addEventListener('abort', wake);
    return promise.finally(() => {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
      all.delete(wake);
      if (all.size === 0) waiting.delete(id);
    });
  }

  /** Tells when the last call that waits for a question is gone, or a first one comes. */
  function countWaiting(workspace: WorkspaceContext, id: string, more: 1 | -1): void {
    const before = waitsFor.get(id) ?? 0;
    const now = before + more;
    if (now > 0) waitsFor.set(id, now);
    else waitsFor.delete(id);
    const isOther = before === 0 || now === 0;
    const question = isOther && workspace.userQuestions.find(id);
    if (question && isOpen(workspace, question)) changed(workspace);
  }

  async function waitForEnd(
    workspace: WorkspaceContext,
    asker: Asker,
    id: string,
    { ms, signal }: { ms: number; signal: AbortSignal },
  ): Promise<Result<QuestionState>> {
    const until = performance.now() + ms;
    while (true) {
      const question = askedBy(workspace, asker).find((each) => each.id === id);
      if (!question) return noSuchQuestion();
      const now = describe(workspace, question);
      if (!workspace.mcpConnections.find(asker.connectionId)) {
        return refused('conflict', 'This connection was revoked.');
      }
      const left = Math.min(until - performance.now(), dayMs - ageOf(question));
      if (now.state !== 'open' || left <= 0 || signal.aborted) return done(now);
      await change(workspace, left, signal);
    }
  }

  return {
    list,

    /** Asking the same again, as after a broken connection, gives the question that is there. */
    ask(
      workspace: WorkspaceContext,
      asker: Asker,
      wanted: Pick<UserQuestion, 'text' | 'choices'>,
    ): Result<QuestionState> {
      const text = plainText(wanted.text);
      if (text === '') return refused('invalid', 'The question has no words.');
      // The button shows exactly what is sent back.
      const choices = [...new Set(wanted.choices.map(plainLine))].filter(Boolean);
      const { userQuestions } = workspace;
      const open = askedBy(workspace, asker).filter((each) => isOpen(workspace, each));
      const same = open.find((each) => Bun.deepEquals([each.text, each.choices], [text, choices]));
      if (same) return done(describe(workspace, same));
      if (open.length >= mostOpen) {
        return refused(
          'conflict',
          `${mostOpen} of your questions are still open. Wait for an answer with read_answer, or go on without one.`,
        );
      }
      const question: StoredUserQuestion = {
        ...{ id: newId(), text, choices, askedAt: clock.now().toISOString() },
        ...{ askedBy: asker.name, agentId: asker.agentId, connectionId: asker.connectionId },
        ...{ state: 'open', answer: null },
      };
      for (const each of userQuestions.list()) {
        if (ageOf(each) >= keptMs) userQuestions.remove(each.id);
      }
      userQuestions.save(question);
      changed(workspace, question);
      return done(describe(workspace, question));
    },

    /** The questions of one asker and their answers, newest first. */
    listAskedBy: (workspace: WorkspaceContext, asker: Asker): QuestionState[] =>
      askedBy(workspace, asker)
        .map((question) => describe(workspace, question))
        .toReversed(),

    /**
     * Waits until the question is no longer open, for `ms` at most. It also stops when the
     * connection it waits through is gone, or when `signal` says so.
     */
    async wait(
      workspace: WorkspaceContext,
      asker: Asker,
      id: string,
      limits: { ms: number; signal: AbortSignal },
    ): Promise<Result<QuestionState>> {
      if (!askedBy(workspace, asker).some((each) => each.id === id)) return noSuchQuestion();
      countWaiting(workspace, id, 1);
      try {
        return await waitForEnd(workspace, asker, id, limits);
      } finally {
        countWaiting(workspace, id, -1);
      }
    },

    answer: (workspace: WorkspaceContext, id: string, answer: string) =>
      settle(workspace, id, { state: 'answered', answer }),
    dismiss: (workspace: WorkspaceContext, id: string) =>
      settle(workspace, id, { state: 'dismissed', answer: null }),

    /** Ends those of a connection or an agent that is gone, and the calls that wait for them. */
    endOrphans(workspace: WorkspaceContext): void {
      const orphans = workspace.userQuestions
        .list()
        .filter((question) => question.state === 'open' && !isOpen(workspace, question));
      if (orphans.length === 0) return;
      for (const question of orphans) {
        workspace.userQuestions.save({ ...question, state: 'ended' });
      }
      changed(workspace);
    },
  };
}

function noSuchQuestion() {
  return refused('not_found', 'There is no such question.');
}
