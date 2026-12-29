import type { Agent, LiveEvent, NoticeEvent, UserQuestion } from '@eng/contracts';
import {
  type Agents,
  type Clock,
  createNotificationDispatcher,
  type NotificationMessage,
  type NotificationStore,
  type Notifier,
  openWorkspace,
  type UserQuestions,
  type WorkspaceContext,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import type { Logger } from 'pino';
import { createOpenPages } from './open-pages';

interface Options {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  notifications: NotificationStore;
  notifier: Notifier;
  clock: Clock;
  logger: Logger;
  agents: Pick<Agents, 'list' | 'question'>;
  questions: Pick<UserQuestions, 'list'>;
}

const tagOf = {
  agent: ({ id }: Pick<Agent, 'id'>) => `agent-${id}`,
  question: ({ id }: Pick<UserQuestion, 'id'>) => `question-${id}`,
};

/** Makes what happens into what the user is told, on the open pages and on the devices. */
export function createNews(options: Options) {
  const { workspaces, contexts, agents, questions, logger } = options;
  const openPages = createOpenPages(remind);
  const onError = (error: unknown) => logger.warn({ err: error }, 'notification failed');
  const { dispatch, remind: remindOf } = createNotificationDispatcher({
    ...{ workspaces, store: options.notifications, notifier: options.notifier },
    ...{ pages: openPages, clock: options.clock, onError },
  });

  /** All that waits for an answer is worked out from these, whenever it is needed. */
  const activeWorkspaces = () =>
    workspaces.list().flatMap(({ id, archived }) => {
      const opened = archived ? undefined : openWorkspace(contexts, id);
      return opened?.ok ? [opened.value] : [];
    });
  // Whether an agent that can't be reached still asks is not known, so its notice stays.
  const waitingTags = () =>
    activeWorkspaces().flatMap((workspace) => [
      ...agents
        .list(workspace)
        .filter(({ state }) => state === 'needs_you' || state === 'offline')
        .map(tagOf.agent),
      ...questions.list(workspace).map(tagOf.question),
    ]);

  function remind(tellPage: (event: NoticeEvent) => void): void {
    tellPage({ type: 'waiting', tags: waitingTags() });
    const tell = (message: NotificationMessage) =>
      remindOf(message, (notice) => tellPage({ type: 'notice', notice, isNews: false }));
    for (const workspace of activeWorkspaces()) {
      for (const question of questions.list(workspace)) tell(ofQuestion(workspace.id, question));
      for (const agent of agents.list(workspace)) {
        if (agent.state === 'needs_you') void tellWhatItAsks(workspace, agent, tell);
      }
    }
  }

  async function tellWhatItAsks(
    workspace: WorkspaceContext,
    agent: Agent,
    tell: (message: NotificationMessage) => unknown,
  ): Promise<void> {
    try {
      const asked = await agents.question(workspace, agent.id);
      // It may have been answered while the machine was asked.
      if (!waitingTags().includes(tagOf.agent(agent))) return;
      const question = asked.ok ? asked.value : null;
      await tell({
        ...ofAgent(workspace.id, agent),
        kind: 'agent_needs_you',
        title: `${agent.title} needs you`,
        body: question?.text || agent.doing || 'Waiting for your approval or input.',
        questionId: question?.id,
        actions: question?.options.map(({ key, label }) => ({
          action: `answer:${key}`,
          title: label,
        })),
      });
    } catch (error) {
      onError(error);
    }
  }

  return {
    openPages,

    tellUser(workspaceId: string, event: LiveEvent): void {
      const mayHaveEnded =
        event.type === 'agent_removed' ||
        event.type === 'user_questions' ||
        (event.type === 'agent' && event.agent.state !== 'needs_you');
      if (mayHaveEnded && openPages.hasAny()) {
        openPages.send({ type: 'waiting', tags: waitingTags() });
      }
      if (event.type === 'agent' && event.news === 'needs_you') {
        const opened = openWorkspace(contexts, workspaceId);
        if (opened.ok) void tellWhatItAsks(opened.value, event.agent, dispatch);
      } else if (event.type === 'agent' && event.news === 'finished') {
        const { title, problem } = event.agent;
        void dispatch({
          ...ofAgent(workspaceId, event.agent),
          kind: problem === null ? 'agent_finished' : 'agent_failed',
          title: problem === null ? `${title} finished` : `${title} failed`,
          body: problem ?? 'Agent finished its turn.',
        });
      } else if (
        event.type === 'ai_review' &&
        (event.review.state === 'finished' || event.review.state === 'failed')
      ) {
        const { state, problem, summary } = event.review;
        const failed = state === 'failed';
        void dispatch({
          workspaceId,
          kind: 'review_finished',
          title: failed ? 'AI review failed' : 'AI review finished',
          body: failed
            ? (problem ?? 'The review did not complete.')
            : (summary ?? 'Review results are ready.'),
          url: `/w/${workspaceId}/reviews/${event.changeId}`,
          tag: `review-${event.changeId}`,
        });
      } else if (event.type === 'user_questions' && event.asked) {
        void dispatch(ofQuestion(workspaceId, event.asked));
      }
    },
  };
}

const ofAgent = (workspaceId: string, agent: Agent) => ({
  workspaceId,
  url: `/w/${workspaceId}/agents/${agent.id}`,
  tag: tagOf.agent(agent),
  agentId: agent.id,
});

const ofQuestion = (workspaceId: string, question: UserQuestion): NotificationMessage => ({
  workspaceId,
  kind: 'agent_needs_you',
  title: `${question.askedBy} asks you something`,
  body: question.text,
  url: `/w/${workspaceId}/agents${question.agentId ? `/${question.agentId}` : ''}`,
  tag: tagOf.question(question),
  agentId: question.agentId ?? undefined,
});
