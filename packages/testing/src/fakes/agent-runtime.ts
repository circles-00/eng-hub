import type { AgentQuestion } from '@eng/contracts';
import type {
  AgentHost,
  AgentLaunch,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  MachineProblem,
  SeenAgent,
  TerminalScreen,
  TerminalSize,
} from '@eng/core';

interface FakeAgent {
  host: AgentHost;
  launch: AgentLaunch;
  seen: SeenAgent;
  question: AgentQuestion | null;
  /** What it was told, in order. */
  prompts: string[];
  /** Everything that was typed in its terminal. */
  typed: string;
  lines: string[];
  terminal: { size: TerminalSize; draw: () => void; close: () => void } | undefined;
}

interface Watcher {
  host: AgentHost;
  tell: (sighting: AgentSighting) => void;
}

/** Agents in memory. A new one waits, works when it is told something, and stops when a test says. */
export function createFakeAgentRuntime() {
  const agents = new Map<string, FakeAgent>();
  /** Conversations that were begun, which outlive the agent. */
  const conversations = new Set<string>();
  const watchers = new Set<Watcher>();
  const unreachable = new Map<string, MachineProblem>();
  let turn = 0;
  let startProblem: AgentProblem | undefined;

  const isAt = (host: AgentHost, other: AgentHost) =>
    host.session === other.session && host.machine.id === other.machine.id;

  function sight(host: AgentHost): AgentSighting {
    const problem = unreachable.get(host.machine.device);
    if (problem) return { ok: false, problem };
    const here = [...agents].filter(([, agent]) => isAt(agent.host, host));
    return { ok: true, agents: new Map(here.map(([id, { seen }]) => [id, { ...seen }])) };
  }

  function tellAll() {
    for (const { host, tell } of [...watchers]) tell(sight(host));
  }

  function reach(host: AgentHost, agentId: string): AgentResult<FakeAgent> {
    const problem = unreachable.get(host.machine.device);
    if (problem) return failed({ kind: 'machine', problem });
    const agent = agents.get(agentId);
    return agent && isAt(agent.host, host)
      ? { ok: true, value: agent }
      : failed({ kind: 'not_running' });
  }

  function find(agentId: string): FakeAgent {
    const agent = agents.get(agentId);
    if (!agent) throw new Error(`No agent ${agentId} runs`);
    return agent;
  }

  function set(agentId: string, seen: Partial<SeenAgent>, question: AgentQuestion | null = null) {
    const agent = find(agentId);
    turn += 1;
    agent.seen = { ...agent.seen, ...seen, turn };
    agent.question = question;
    agent.terminal?.draw();
    tellAll();
  }

  function end(agentId: string) {
    agents.get(agentId)?.terminal?.close();
    agents.delete(agentId);
    tellAll();
  }

  const runtime: AgentRuntime = {
    async start(host, launch) {
      const problem = unreachable.get(host.machine.device);
      if (problem) return failed({ kind: 'machine', problem });
      if (startProblem) return failed(startProblem);
      if (agents.has(launch.agentId)) return done;
      turn += 1;
      const isKnown = conversations.has(launch.conversation);
      conversations.add(launch.conversation);
      agents.set(launch.agentId, {
        host,
        launch,
        seen: { activity: isKnown ? 'waiting' : 'working', turn, doing: null },
        question: null,
        prompts: isKnown ? [] : [launch.prompt],
        typed: '',
        lines: isKnown ? ['It goes on.'] : launch.prompt.split('\n').map((line) => `> ${line}`),
        terminal: undefined,
      });
      tellAll();
      return done;
    },
    async stop(host, agentId) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent.problem.kind === 'not_running' ? done : agent;
      end(agentId);
      return done;
    },
    async prompt(host, agentId, text) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      const { activity } = agent.value.seen;
      if (activity === 'asking') return failed({ kind: 'asking' });
      if (activity === 'unclear') return failed({ kind: 'unclear' });
      agent.value.prompts.push(text);
      agent.value.lines.push(...text.split('\n').map((line) => `> ${line}`));
      set(agentId, { activity: 'working' });
      return done;
    },
    async question(host, agentId) {
      const agent = reach(host, agentId);
      return agent.ok ? { ok: true, value: agent.value.question } : agent;
    },
    async answer(host, agentId, { questionId, key }) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      const { question } = agent.value;
      const chosen = question?.options.find((option) => option.key === key);
      if (question?.id !== questionId || !chosen) return failed({ kind: 'other_question' });
      agent.value.lines.push(`Answered: ${chosen.label}`);
      set(agentId, { activity: 'working' });
      return { ok: true, value: chosen.label };
    },
    watch(host, tell) {
      const watcher = { host, tell };
      watchers.add(watcher);
      queueMicrotask(() => watchers.has(watcher) && tell(sight(host)));
      return { stop: () => void watchers.delete(watcher) };
    },
    async openTerminal(host, agentId, wanted, onScreen) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      const found = agent.value;
      const closed = Promise.withResolvers<void>();
      found.terminal?.close();
      let back = 0;
      const draw = () => onScreen(screenOf(found, terminal.size, back));
      const terminal = { size: wanted, draw, close: closed.resolve };
      found.terminal = terminal;
      draw();
      const type = (text: string) => {
        found.typed += text;
        const last = found.lines.at(-1) ?? '';
        if (text === '\r') found.lines.push('');
        else found.lines[found.lines.length - 1] = last + text;
        back = 0;
        draw();
      };
      return {
        ok: true,
        value: {
          resize(size) {
            terminal.size = size;
            draw();
          },
          press: type,
          paste: type,
          scroll(lines) {
            back = Math.max(0, back + lines);
            draw();
          },
          closed: closed.promise,
          close: closed.resolve,
        },
      };
    },
  };

  return {
    runtime,
    agent: find,
    isRunning: (agentId: string) => agents.has(agentId),
    /** Changes what an agent does, as a new turn. */
    set,
    /** Adds output to its terminal. */
    write(agentId: string, ...lines: string[]) {
      const agent = find(agentId);
      agent.lines.push(...lines);
      agent.terminal?.draw();
    },
    /** It exits by itself. */
    end,
    /** Undefined makes the machine answer again. */
    setUnreachable(device: string, problem?: MachineProblem) {
      if (problem) unreachable.set(device, problem);
      else unreachable.delete(device);
      if (problem)
        for (const { host, terminal } of agents.values()) {
          if (host.machine.device === device) terminal?.close();
        }
      tellAll();
    },
    failStart(problem?: AgentProblem) {
      startProblem = problem;
    },
  };
}

export type FakeAgentRuntime = ReturnType<typeof createFakeAgentRuntime>;

function screenOf(
  { lines }: FakeAgent,
  { columns, rows }: TerminalSize,
  back: number,
): TerminalScreen {
  const end = Math.max(Math.min(rows, lines.length), lines.length - back);
  const shown = lines.slice(Math.max(0, end - rows), end).map((line) => line.slice(0, columns));
  return { full: true, columns, rows, text: `\u001b[2J\u001b[H${shown.join('\r\n')}` };
}

const done = { ok: true, value: undefined } as const;

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
