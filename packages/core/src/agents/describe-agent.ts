import { type Agent, type AgentState, agentTools, type WaitingPrompt } from '@eng/contracts';
import { machineProblemText } from '../machines/problems';
import type { AgentProblem } from '../ports/agent-runtime';
import type { MachineAccess } from '../ports/machine-access';
import type { StoredAgent } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { type Result, refused } from '../result';
import { commentsOf } from './change-branch';

/** `reachable` is false once its machine did not answer. */
export function describeAgent(
  agent: StoredAgent,
  reachable: boolean,
  waiting: WaitingPrompt[],
): Agent {
  const { id, title, machineId, device, repository, source, permissions, tool, model } = agent;
  const { startedAt, changedAt, problem, step, seen, work, worktree } = agent;
  return {
    id,
    title,
    state: stateOf(agent, reachable),
    doing: step ?? seen?.doing ?? null,
    problem,
    turn: seen?.turn ?? 0,
    machineId,
    device,
    tool,
    model,
    outside: false,
    repository,
    source,
    comments: commentsOf(agent),
    permissions,
    folder: work?.folder ?? null,
    branch: worktree?.branch ?? null,
    conversation: agent.conversation,
    waiting,
    startedAt,
    changedAt,
  };
}

const states = { working: 'working', asking: 'needs_you', unclear: 'unclear' } as const;

export function stateOf(
  { phase, seen, unread }: Pick<StoredAgent, 'phase' | 'seen' | 'unread'>,
  reachable: boolean,
): AgentState {
  if (phase !== 'running') return phase;
  if (!reachable) return 'offline';
  if (!seen) return 'starting';
  if (seen.activity === 'waiting') return unread ? 'done' : 'idle';
  return states[seen.activity];
}

export function findAgent({ agents }: WorkspaceContext, id: string): Result<StoredAgent> {
  const agent = agents.find(id);
  return agent ? { ok: true, value: agent } : noSuchAgent();
}

export function noSuchAgent() {
  return refused('not_found', 'This agent does not exist in this workspace.');
}

export function agentProblemText(
  problem: AgentProblem,
  machine: Pick<MachineAccess, 'device' | 'login'>,
): string {
  switch (problem.kind) {
    case 'machine':
      return machineProblemText(problem.problem, machine);
    case 'no_runner':
      return `The program that keeps agents running does not start on ${machine.device}. Check the machine under Machines, which shows how to install it.`;
    case 'no_tool':
      return `${agentTools[problem.tool].name} is not installed on ${machine.device}.`;
    case 'ended_at_once': {
      const name = agentTools[problem.tool].name;
      return problem.said
        ? `${name} ended right after it was started on ${machine.device}. It said: ${problem.said}`
        : `${name} ended right after it was started on ${machine.device}, and said nothing. Run it there yourself to see why. It may need an update or a sign-in.`;
    }
    case 'not_isolated':
      return `${agentTools[problem.tool].name} was not started. The hub could not switch off its connections to other services on ${machine.device}, and with them it could post there without asking you.`;
    case 'not_running':
      return 'This agent has stopped. Continue it first.';
    case 'asking':
      return 'It asks something first. Answer that, and send this after it.';
    case 'unclear':
      return 'It shows something the hub does not know. Look at its terminal and answer it there.';
    case 'in_shell':
      return 'Its terminal is set to run a shell command. Clear that there, and send this again.';
    case 'has_text':
      return 'There is unsent text in the box of its terminal, which this would join. Send or clear that there, and send this again.';
    case 'showing':
      return 'It shows what a command opened. Close that first, and send this after it.';
    case 'working':
      return 'It is at work. Stop what it does, or wait until it is done.';
    case 'unsure':
      return 'The connection broke, so this may have arrived. Look at the conversation before you try again.';
    case 'not_changed':
      return 'It did not change that, and still works as before.';
    case 'passes_anything':
      return 'This was not changed. This session can work without asking at all, and would do that for a moment on the way there. Change it in its terminal with Shift+Tab.';
    case 'not_taken':
      return 'It did not take this, and nothing was sent. Try again, or type it in the terminal.';
    case 'other_question':
      return 'It shows something else by now, so nothing was chosen. Look at it again.';
    case 'not_found':
      return 'That item is no longer in this conversation.';
    case 'no_folder':
      return `That folder is no longer on ${machine.device}.`;
    case 'cannot_stop':
      return 'This background shell cannot be stopped from here. Stop it from the terminal.';
  }
}
