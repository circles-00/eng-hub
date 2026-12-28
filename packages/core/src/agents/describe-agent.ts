import type { Agent, AgentState } from '@eng/contracts';
import { machineProblemText } from '../machines/problems';
import type { AgentProblem } from '../ports/agent-runtime';
import type { MachineAccess } from '../ports/machine-access';
import type { StoredAgent } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { type Result, refused } from '../result';

/** `reachable` is false once its machine did not answer. */
export function describeAgent(agent: StoredAgent, reachable: boolean): Agent {
  const { id, title, machineId, device, repository, source, permissions } = agent;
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
    repository,
    source,
    permissions,
    folder: work?.folder ?? null,
    branch: worktree?.branch ?? null,
    startedAt,
    changedAt,
  };
}

const states = { working: 'working', asking: 'needs_you', unclear: 'unclear' } as const;

function stateOf({ phase, seen, unread }: StoredAgent, reachable: boolean): AgentState {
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
    case 'no_claude':
      return `Claude Code is not installed on ${machine.device}. The machine's page shows how to install it.`;
    case 'ended_at_once':
      return `Claude ended right after it was started on ${machine.device}. Run claude there yourself to see why. It may need an update or a sign-in.`;
    case 'not_running':
      return 'This agent has stopped. Continue it first.';
    case 'asking':
      return 'It asks something first. Answer that, and send this after it.';
    case 'unclear':
      return 'It shows something the hub does not know. Look at its terminal and answer it there.';
    case 'other_question':
      return 'It asks something else by now. Nothing was pressed.';
  }
}
