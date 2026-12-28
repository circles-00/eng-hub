import type { UnsentPrompt, WaitingPrompt } from '@eng/contracts';
import type { AgentProblem, AgentResult } from '../ports/agent-runtime';
import type { StoredPrompt } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Problem, type Result, refused } from '../result';

/** How to send to one agent. */
export interface Recipient {
  /** Sends it only while the agent waits. */
  prompt(text: string): Promise<AgentResult<string | null>>;
  steer(texts: readonly string[]): Promise<{ taken: number; problem: AgentProblem | null }>;
  refuse(problem: AgentProblem): { ok: false; problem: Problem };
}

interface Services {
  reach(workspace: WorkspaceContext, agentId: string): Result<Recipient>;
  /** As far as was seen. Asking keeps the hub looking at it. */
  stateOf(workspace: WorkspaceContext, agentId: string): 'waiting' | 'busy' | 'gone';
  /** Tells that what waits for an agent is different now. */
  changed(workspace: WorkspaceContext, agentId: string): void;
  sent(workspace: WorkspaceContext, agentId: string, text: string): void;
  onError(error: unknown): void;
}

/** What was sent is known for so many, so that a page that asks again gets the same answer. */
const keptSent = 50;
/** How often it is tried again, for when nothing tells that the agent can take it. */
const retryMs = 5_000;

/** With these the agent may take it later, and nothing of it was sent. */
const passes = new Set<AgentProblem['kind']>([
  ...(['working', 'asking', 'showing', 'unclear', 'in_shell'] as const),
  ...(['machine', 'not_running'] as const),
]);

/** These hold it for the user, who sees why and decides. */
const holds = new Set<AgentProblem['kind']>(['unsure', 'has_text']);

const unsure =
  'The connection broke while this was sent, so it may have arrived. Look at the conversation before you send it again.';

/**
 * Keeps what the user sends to an agent at work, and sends it when the agent waits, one after the
 * other. Each goes there once: it is marked before it is sent, and only what surely did not arrive
 * is sent again without the user. None passes an earlier one, also not one that the user has to
 * decide about.
 */
export function createWaitingPrompts(services: Services) {
  const { reach, stateOf, changed, onError } = services;
  /** By agent. Everything that is sent to one goes through here in turn. */
  const lanes = new Map<string, Promise<unknown>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Those whose turn to send what waits is still to come. */
  const tending = new Set<string>();

  const all = (workspace: WorkspaceContext, agentId: string) =>
    workspace.prompts.list().filter((each) => each.agentId === agentId && each.state !== 'sent');

  function inLane<Value>(agentId: string, work: () => Promise<Value>): Promise<Value> {
    const turn = (lanes.get(agentId) ?? Promise.resolve()).then(work);
    const settled = turn.catch(() => {});
    lanes.set(agentId, settled);
    void settled.then(() => {
      if (lanes.get(agentId) === settled) lanes.delete(agentId);
    });
    return turn;
  }

  function mark(
    workspace: WorkspaceContext,
    prompts: readonly StoredPrompt[],
    state: StoredPrompt['state'],
    problem: string | null = null,
  ): void {
    for (const prompt of prompts) {
      const text = state === 'sent' ? '' : prompt.text;
      workspace.prompts.save({ ...prompt, text, state, problem });
      if (state === 'sent') services.sent(workspace, prompt.agentId, prompt.text);
    }
    const sent = workspace.prompts.list().filter((each) => each.state === 'sent');
    for (const { id } of sent.slice(0, -keptSent)) workspace.prompts.remove(id);
    const [first] = prompts;
    if (first) changed(workspace, first.agentId);
  }

  /** What becomes of one that was not taken. */
  function settleFailed(
    workspace: WorkspaceContext,
    prompt: StoredPrompt,
    recipient: Recipient,
    problem: AgentProblem,
  ): void {
    if (problem.kind === 'unsure') mark(workspace, [prompt], 'held', unsure);
    else if (passes.has(problem.kind)) mark(workspace, [prompt], 'waiting');
    else mark(workspace, [prompt], 'held', recipient.refuse(problem).problem.message);
  }

  /** Sends one to an agent that waits. */
  async function deliver(workspace: WorkspaceContext, prompt: StoredPrompt, recipient: Recipient) {
    mark(workspace, [prompt], 'sending');
    const result = await recipient.prompt(prompt.text);
    if (result.ok) mark(workspace, [prompt], 'sent');
    else settleFailed(workspace, prompt, recipient, result.problem);
    return result;
  }

  /** `failed` is the one that was not taken. Those behind it wait. */
  async function deliverNow(
    workspace: WorkspaceContext,
    prompts: readonly StoredPrompt[],
    recipient: Recipient,
  ): Promise<{ problem: AgentProblem | null; failed: string | undefined }> {
    mark(workspace, prompts, 'sending');
    const { taken, problem } = await recipient.steer(prompts.map(({ text }) => text));
    mark(workspace, prompts.slice(0, taken), 'sent');
    const [failed, ...rest] = prompts.slice(taken);
    if (failed && problem) settleFailed(workspace, failed, recipient, problem);
    mark(workspace, rest, 'waiting');
    return { problem, failed: failed?.id };
  }

  const nextFor = (workspace: WorkspaceContext, agentId: string) => {
    const [first] = all(workspace, agentId);
    return first?.state === 'waiting' ? first : undefined;
  };

  /** One with all before it. Undefined when the user has to decide about one of those first. */
  function upTo(workspace: WorkspaceContext, agentId: string, promptId: string) {
    const prompts = all(workspace, agentId);
    const until = prompts.slice(0, prompts.findIndex(({ id }) => id === promptId) + 1);
    return until.slice(0, -1).some(({ state }) => state === 'held') ? undefined : until;
  }

  /** Sends what waits, for as long as the agent takes it, and comes back while some is left. */
  function tend(workspace: WorkspaceContext, agentId: string): void {
    clearTimeout(timers.get(agentId));
    timers.delete(agentId);
    if (!nextFor(workspace, agentId)) return;
    const state = stateOf(workspace, agentId);
    if (state === 'gone') return;
    const timer = setTimeout(() => tend(workspace, agentId), retryMs);
    timer.unref();
    timers.set(agentId, timer);
    if (state !== 'waiting' || tending.has(agentId)) return;
    tending.add(agentId);
    inLane(agentId, async () => {
      tending.delete(agentId);
      for (;;) {
        const next = nextFor(workspace, agentId);
        const recipient = reach(workspace, agentId);
        if (!next || !recipient.ok) return;
        const result = await deliver(workspace, next, recipient.value);
        if (!result.ok) return;
      }
    }).catch(onError);
  }

  /** For an agent that the user removed. */
  function forget(workspace: WorkspaceContext, agentId: string): void {
    clearTimeout(timers.get(agentId));
    timers.delete(agentId);
    for (const prompt of workspace.prompts.list()) {
      if (prompt.agentId === agentId) workspace.prompts.remove(prompt.id);
    }
  }

  return {
    of: (workspace: WorkspaceContext, agentId: string): WaitingPrompt[] =>
      all(workspace, agentId).flatMap(({ id, text, state, problem }) =>
        state === 'sent' ? [] : [{ id, text, state, problem }],
      ),

    tend,
    forget,

    /** What was never sent to sessions that ended without the hub. */
    unsent: (workspace: WorkspaceContext): UnsentPrompt[] =>
      workspace.prompts
        .list()
        .filter(({ state, agentId }) => state !== 'sent' && stateOf(workspace, agentId) === 'gone')
        .map(({ id, agentId, text, problem }) => ({ id, agentId, text, problem })),

    /** For when the hub starts. What was on its way then may have arrived. */
    settle(workspace: WorkspaceContext): void {
      const prompts = workspace.prompts.list();
      for (const prompt of prompts) {
        if (prompt.state === 'sending') {
          workspace.prompts.save({ ...prompt, state: 'held', problem: unsure });
        }
      }
      for (const agentId of new Set(prompts.map((each) => each.agentId))) tend(workspace, agentId);
    },

    /** Refuses only what was surely not sent and is not kept. */
    async send(
      workspace: WorkspaceContext,
      agentId: string,
      { text, when, promptId }: { text: string; when: 'now' | 'in_turn'; promptId: string },
    ): Promise<Result<{ isWaiting: boolean; said: string | null }>> {
      const isKept = () => {
        const kept = workspace.prompts.find(promptId);
        return kept !== undefined && kept.state !== 'sent';
      };
      if (workspace.prompts.find(promptId)) return done({ isWaiting: isKept(), said: null });
      const recipient = reach(workspace, agentId);
      if (!recipient.ok) return recipient;
      const isBehind = when === 'in_turn' && all(workspace, agentId).length > 0;
      const prompt: StoredPrompt = { id: promptId, agentId, text, state: 'waiting', problem: null };
      workspace.prompts.save(prompt);
      if (isBehind) {
        changed(workspace, agentId);
        tend(workspace, agentId);
        return done({ isWaiting: true, said: null });
      }
      return inLane(agentId, async () => {
        const now = workspace.prompts.find(promptId);
        // It was taken back, or sent with the others, while this waited.
        if (now?.state !== 'waiting') return done({ isWaiting: isKept(), said: null });
        const batch = upTo(workspace, agentId, promptId);
        if (!batch) return done({ isWaiting: true, said: null });
        let said: string | null = null;
        let problem: AgentProblem | null;
        if (when === 'now') {
          const sent = await deliverNow(workspace, batch, recipient.value);
          // One before it was not taken, so this waits behind that.
          if (sent.failed !== undefined && sent.failed !== promptId) {
            return done({ isWaiting: true, said: null });
          }
          problem = sent.problem;
        } else {
          const result = await deliver(workspace, now, recipient.value);
          problem = result.ok ? null : result.problem;
          said = result.ok ? result.value : null;
        }
        const waits =
          when === 'in_turn' && (problem?.kind === 'working' || problem?.kind === 'asking');
        if (problem && !waits && !holds.has(problem.kind)) {
          workspace.prompts.remove(promptId);
          changed(workspace, agentId);
          return recipient.value.refuse(problem);
        }
        return done({ isWaiting: isKept(), said });
      }).finally(() => tend(workspace, agentId));
    },

    /** Null sends all that wait. */
    async sendWaiting(
      workspace: WorkspaceContext,
      agentId: string,
      promptId: string | null,
    ): Promise<Result<void>> {
      const recipient = reach(workspace, agentId);
      if (!recipient.ok) return recipient;
      return inLane(agentId, async () => {
        const prompts = all(workspace, agentId);
        const last = promptId ?? prompts.findLast(({ state }) => state === 'waiting')?.id;
        // Otherwise it was sent or taken back by now, and pages were told.
        if (!last || !prompts.some(({ id }) => id === last)) return done(undefined);
        const batch = upTo(workspace, agentId, last);
        if (!batch) {
          return refused(
            'conflict',
            'A message before this one was not sent. Send that again or take it back first.',
          );
        }
        const { problem } = await deliverNow(workspace, batch, recipient.value);
        return problem ? recipient.value.refuse(problem) : done(undefined);
      }).finally(() => tend(workspace, agentId));
    },

    remove(workspace: WorkspaceContext, agentId: string, promptId: string): Result<void> {
      const prompt = all(workspace, agentId).find(({ id }) => id === promptId);
      if (!prompt || prompt.state === 'sending') {
        return refused('conflict', 'It was sent already, so it can’t be taken back.');
      }
      workspace.prompts.remove(promptId);
      changed(workspace, agentId);
      tend(workspace, agentId);
      return done(undefined);
    },

    close(): void {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
