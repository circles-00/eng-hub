import {
  type AgentCommand,
  type AgentQuestion,
  type AgentSettings,
  type Arrangement,
  type ConversationItem,
  emptySessionDetails,
  type SessionDetails,
  type SessionTelemetry,
} from '@eng/contracts';
import type {
  AgentHost,
  AgentLaunch,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  ConversationSighting,
  MachineAccess,
  MachineProblem,
  SeenAgent,
  TerminalScreen,
  TerminalSize,
} from '@eng/core';

interface FakeAgent {
  host: AgentHost;
  /** Undefined for one that was started elsewhere. */
  launch: AgentLaunch | undefined;
  seen: SeenAgent;
  question: AgentQuestion | null;
  /** What it asks right after that, in the same turn. */
  later: AgentQuestion[];
  settings: AgentSettings;
  /** What it was told, in order. */
  prompts: string[];
  /** Everything that was typed in its terminal. */
  typed: string;
  lines: string[];
  terminals: Set<{ draw: () => void; close: () => void }>;
  /** The last one that was asked for. */
  size: TerminalSize | undefined;
}

interface FakeShell extends Pick<FakeAgent, 'host' | 'lines' | 'typed' | 'terminals' | 'size'> {
  folder: string;
  /** What runs in it, the program in front first. */
  running: string[];
}

interface Watcher {
  host: AgentHost;
  tell: (sighting: AgentSighting) => void;
}

interface Conversation {
  items: ConversationItem[];
  details: SessionDetails;
  shellOutputs: Map<string, { output: string; cut: boolean }>;
  subagents: Map<string, { items: ConversationItem[]; telemetry: SessionTelemetry | null }>;
  /** The tool keeps it in a way that is not known. */
  isUnreadable: boolean;
}

interface Reader {
  id: string;
  device: string;
  tell: (sighting: ConversationSighting) => void;
}

/** Of a terminal that was started elsewhere, which nothing here changes. */
const outsideSize = { columns: 100, rows: 30 };

/** What a command does: open something, or only write a line. */
type Opened = Pick<AgentQuestion, 'text'> & Partial<AgentQuestion>;

/** Agents in memory. A new one waits, works when it is told something, and stops when a test says. */
export function createFakeAgentRuntime() {
  const agents = new Map<string, FakeAgent>();
  const shells = new Map<string, FakeShell>();
  /** By session and machine. */
  const arrangements = new Map<string, { arrangement: Arrangement; version: number }>();
  /** They outlive the agent. */
  const conversations = new Map<string, Conversation>();
  const readers = new Set<Reader>();
  /** Those of an earlier version of the hub that were ended. */
  const endedEarlier: string[] = [];
  const watchers = new Set<Watcher>();
  const opens = new Map<string, Opened | string>();
  const added: AgentCommand[] = [];
  /** Files that agents were given, by path from the home folder. */
  const attached = new Map<string, Uint8Array<ArrayBuffer>>();
  const unreachable = new Map<string, MachineProblem>();
  /** How long it takes until a conversation is read. */
  let readMs = 0;
  let pieces = 1;
  let turn = 0;
  let startProblem: AgentProblem | undefined;

  const isAt = (host: AgentHost, other: AgentHost) =>
    host.session === other.session && host.machine.id === other.machine.id;

  const placeOf = ({ machine, session }: AgentHost) => `${session} ${machine.id}`;

  function sight(host: AgentHost): AgentSighting {
    const problem = unreachable.get(host.machine.device);
    if (problem) return { ok: false, problem };
    const here = [...agents].filter(([, agent]) => isAt(agent.host, host));
    return { ok: true, agents: new Map(here.map(([id, { seen }]) => [id, { ...seen }])) };
  }

  function read({ id, device, tell }: Reader) {
    const problem = unreachable.get(device);
    const { items, details, isUnreadable } = conversations.get(id) ?? {
      items: [],
      details: emptySessionDetails,
      isUnreadable: false,
    };
    if (problem) tell({ ok: false, problem: { kind: 'machine', problem } });
    else if (isUnreadable) tell({ ok: false, problem: { kind: 'unreadable' } });
    else tell({ ok: true, items: [...items], details: structuredClone(details) });
  }

  function tellAll() {
    for (const { host, tell } of [...watchers]) tell(sight(host));
    for (const reader of [...readers]) read(reader);
  }

  /** A conversation gets an item, or another state of one that it has. */
  function say({ seen }: FakeAgent, ...items: ConversationItem[]) {
    const conversation = conversations.get(seen.conversation?.id ?? '');
    for (const item of items) {
      const at = conversation?.items.findIndex(({ id }) => id === item.id) ?? -1;
      if (at < 0) conversation?.items.push(item);
      else conversation?.items.splice(at, 1, item);
    }
  }

  const promptOf = (text: string): ConversationItem => ({
    id: crypto.randomUUID(),
    kind: 'prompt',
    text,
  });
  const draw = ({ terminals }: Pick<FakeAgent, 'terminals'>) => {
    for (const terminal of terminals) terminal.draw();
  };
  const hangUp = ({ terminals }: Pick<FakeAgent, 'terminals'>) => {
    for (const terminal of terminals) terminal.close();
  };

  function reach(host: AgentHost, agentId: string): AgentResult<FakeAgent> {
    const problem = unreachable.get(host.machine.device);
    if (problem) return failed({ kind: 'machine', problem });
    const agent = agents.get(agentId);
    return agent && isAt(agent.host, host)
      ? { ok: true, value: agent }
      : failed({ kind: 'not_running' });
  }

  function reachTerminal(host: AgentHost, id: string): AgentResult<FakeAgent | FakeShell> {
    const agent = reach(host, id);
    const shell = shells.get(id);
    if (agent.ok || agent.problem.kind !== 'not_running') return agent;
    return shell && isAt(shell.host, host) ? { ok: true, value: shell } : agent;
  }

  function find(agentId: string): FakeAgent {
    const agent = agents.get(agentId);
    if (!agent) throw new Error(`No agent ${agentId} runs`);
    return agent;
  }

  function set(
    agentId: string,
    seen: Partial<SeenAgent>,
    question: AgentQuestion | null = null,
    ...later: AgentQuestion[]
  ) {
    const agent = find(agentId);
    turn += 1;
    agent.seen = { ...agent.seen, ...seen, turn };
    agent.question = question;
    agent.later = later;
    draw(agent);
    tellAll();
  }

  function whyNot({ seen: { activity }, question }: FakeAgent): AgentProblem | undefined {
    if (activity === 'asking' || activity === 'unclear') return { kind: activity };
    return question ? { kind: 'showing' } : undefined;
  }

  function take(agentId: string, text: string) {
    const agent = find(agentId);
    agent.prompts.push(text);
    agent.lines.push(...text.split('\n').map((line) => `> ${line}`));
    say(agent, promptOf(text));
    set(agentId, { activity: 'working' });
  }

  function end(agentId: string) {
    const agent = agents.get(agentId);
    if (agent) hangUp(agent);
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
      const { tool, folder, prompt, agentId, claudeFolder } = launch;
      const id = launch.conversation ?? crypto.randomUUID();
      const isKnown = conversations.has(id);
      if (!isKnown) {
        conversations.set(id, {
          items: [promptOf(prompt)],
          details: structuredClone(emptySessionDetails),
          shellOutputs: new Map(),
          subagents: new Map(),
          isUnreadable: false,
        });
      }
      agents.set(agentId, {
        host,
        launch,
        seen: {
          activity: isKnown ? 'waiting' : 'working',
          turn,
          doing: null,
          tool,
          folder,
          startedAt: new Date().toISOString(),
          conversation: { id, claudeFolder },
        },
        question: null,
        later: [],
        settings: { permissions: launch.permissions, model: launch.model },
        prompts: isKnown ? [] : [prompt],
        typed: '',
        lines: isKnown ? ['It goes on.'] : prompt.split('\n').map((line) => `> ${line}`),
        terminals: new Set(),
        size: undefined,
      });
      tellAll();
      return done;
    },
    async stop(host, agentId) {
      // It is still seen while it ends.
      tellAll();
      const agent = reach(host, agentId);
      if (!agent.ok) return agent.problem.kind === 'not_running' ? done : agent;
      end(agentId);
      return done;
    },
    async prompt(host, agentId, text) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      const { activity } = agent.value.seen;
      if (activity === 'working') return failed({ kind: 'working' });
      const problem = whyNot(agent.value);
      if (problem) return failed(problem);
      const opened = opens.get(text);
      if (opened === undefined) take(agentId, text);
      else {
        agent.value.prompts.push(text);
        if (typeof opened === 'string') return { ok: true, value: opened };
        agent.value.question = screenWith(opened);
        tellAll();
      }
      return { ok: true, value: null };
    },
    async steer(host, agentId, texts) {
      let taken = 0;
      for (const text of texts) {
        const agent = reach(host, agentId);
        const problem = agent.ok ? whyNot(agent.value) : agent.problem;
        if (problem) return { taken, problem };
        take(agentId, text);
        taken += 1;
      }
      return { taken, problem: null };
    },
    async settings(host, agentId) {
      const agent = reach(host, agentId);
      return agent.ok ? { ok: true, value: { ...agent.value.settings } } : agent;
    },
    async permit(host, agentId, permissions) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      const problem =
        agent.value.seen.activity === 'working'
          ? ({ kind: 'working' } as const)
          : whyNot(agent.value);
      if (problem) return failed(problem);
      agent.value.settings.permissions = permissions;
      return done;
    },
    async commands({ device }) {
      const problem = unreachable.get(device);
      return problem ? failed({ kind: 'machine', problem }) : { ok: true, value: [...added] };
    },
    async interrupt(host, agentId) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      say(agent.value, { id: crypto.randomUUID(), kind: 'note', text: 'You stopped it here.' });
      set(agentId, { activity: 'waiting' });
      return done;
    },
    async attach(host, agentId, folder, { name, content }) {
      const agent = reach(host, agentId);
      if (!agent.ok) return agent;
      const given = name.replace(/^.*\//, '');
      const [stem, end = ''] = given.split(/(\.[^.]*)$/, 2);
      let file = given;
      for (let number = 2; attached.has(`${folder}/${file}`); number += 1) {
        file = `${stem}-${number}${end}`;
      }
      attached.set(`${folder}/${file}`, new Uint8Array(content));
      return { ok: true, value: `/home/sam/${folder}/${file}` };
    },
    async readAttachment({ device }, folder, { name, largest }) {
      const problem = unreachable.get(device);
      if (problem) return failed({ kind: 'machine', problem });
      const content = attached.get(`${folder}/${name}`);
      return content && !name.includes('/') && content.length <= largest
        ? { ok: true, value: content }
        : failed({ kind: 'not_found' });
    },
    async removeAttachments({ device }, folder) {
      const problem = unreachable.get(device);
      if (problem) return failed({ kind: 'machine', problem });
      for (const path of attached.keys()) if (path.startsWith(`${folder}/`)) attached.delete(path);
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
      const chosen =
        question?.options.find((option) => option.key === key) ??
        question?.actions.find((action) => action.key === key);
      if (question?.id !== questionId || !chosen) return failed({ kind: 'other_question' });
      agent.value.lines.push(`Answered: ${chosen.label}`);
      if (question.kind === 'screen') {
        agent.value.question = agent.value.later.shift() ?? null;
        if (key !== 'esc') agent.value.settings.model = chosen.label;
        tellAll();
        return { ok: true, value: chosen.label };
      }
      const next = agent.value.later.shift();
      if (next) {
        agent.value.question = next;
        draw(agent.value);
      } else set(agentId, { activity: 'working' });
      return { ok: true, value: chosen.label };
    },
    watch(host, tell) {
      const watcher = { host, tell };
      watchers.add(watcher);
      queueMicrotask(() => watchers.has(watcher) && tell(sight(host)));
      return { stop: () => void watchers.delete(watcher) };
    },
    async openTerminal(host, id, wanted, onScreen) {
      const reached = reachTerminal(host, id);
      if (!reached.ok) return reached;
      const found = reached.value;
      const closed = Promise.withResolvers<void>();
      const drawHere = () => onScreen(screenOf(found, found.size ?? wanted));
      const terminal = {
        draw: drawHere,
        close() {
          found.terminals.delete(terminal);
          closed.resolve();
        },
      };
      found.terminals.add(terminal);
      const resize = (size: TerminalSize) => {
        found.size = host.session === null ? outsideSize : size;
        draw(found);
      };
      resize(wanted);
      const type = (text: string) => {
        found.typed += text;
        const last = found.lines.at(-1) ?? '';
        if (text === '\r') found.lines.push('');
        else found.lines[found.lines.length - 1] = last + text;
        draw(found);
      };
      return {
        ok: true,
        value: {
          resize,
          press: type,
          paste: type,
          closed: closed.promise,
          close: terminal.close,
        },
      };
    },
    async terminals(host) {
      const problem = unreachable.get(host.machine.device);
      if (problem) return failed({ kind: 'machine', problem });
      const kept = arrangements.get(placeOf(host));
      const agentsHere = [...agents].filter(([, agent]) => isAt(agent.host, host));
      const shellsHere = [...shells].filter(([, shell]) => isAt(shell.host, host));
      return {
        ok: true,
        value: {
          terminals: [
            ...agentsHere.map(([id, { seen }]) => ({
              ...{ id, kind: 'agent' as const, folder: seen.folder, running: null },
            })),
            ...shellsHere.map(([id, { folder, running }]) => ({
              ...{ id, kind: 'shell' as const, folder, running: running[0] ?? null },
            })),
          ],
          arrangement: structuredClone(kept?.arrangement ?? null),
          version: kept?.version ?? 0,
        },
      };
    },
    async arrange(host, arrangement, version) {
      const problem = unreachable.get(host.machine.device);
      if (problem) return failed({ kind: 'machine', problem });
      const now = arrangements.get(placeOf(host))?.version ?? 0;
      if (now !== version) return { ok: true, value: false };
      arrangements.set(placeOf(host), { arrangement, version: version + 1 });
      return { ok: true, value: true };
    },
    async openShell(host, id, folder) {
      const problem = unreachable.get(host.machine.device);
      if (problem) return failed({ kind: 'machine', problem });
      if (shells.has(id)) return done;
      shells.set(id, {
        ...{ host, folder: folder ?? '/home/sam', running: [], typed: '', lines: ['$ '] },
        ...{ terminals: new Set(), size: undefined },
      });
      return done;
    },
    async runningIn({ machine }, ids) {
      const problem = unreachable.get(machine.device);
      if (problem) return failed({ kind: 'machine', problem });
      const running = ids.flatMap((id) => {
        const programs = shells.get(id)?.running ?? [];
        return programs.length > 0 ? [[id, [...programs]] satisfies [string, string[]]] : [];
      });
      return { ok: true, value: new Map(running) };
    },
    async closeShell(host, id) {
      const found = reachTerminal(host, id);
      if (!found.ok) return found.problem.kind === 'not_running' ? done : found;
      if (agents.has(id)) return failed({ kind: 'not_found' });
      hangUp(found.value);
      shells.delete(id);
      return done;
    },
    async endEarlier({ device }, conversation) {
      const problem = unreachable.get(device);
      if (problem) return failed({ kind: 'machine', problem });
      endedEarlier.push(conversation);
      return done;
    },
    follow({ device }, { id }, tell) {
      const reader = { id, device, tell };
      let isStopped = false;
      const begin = async () => {
        if (readMs > 0) await Bun.sleep(readMs);
        for (let at = 1; at < pieces && !isStopped; at += 1) {
          const { items } = conversations.get(id) ?? { items: [] };
          tell({ ok: true, items: items.slice(0, Math.ceil((items.length * at) / pieces)) });
          await Bun.sleep(80);
        }
        if (isStopped) return;
        readers.add(reader);
        read(reader);
      };
      queueMicrotask(begin);
      return {
        agentIs: () => {},
        stop() {
          isStopped = true;
          readers.delete(reader);
        },
      };
    },
    async readShellOutput({ device }, { id }, shellId) {
      const problem = unreachable.get(device);
      if (problem) return failed({ kind: 'machine', problem });
      const conversation = conversations.get(id);
      const live = conversation?.shellOutputs.get(shellId);
      if (live) return { ok: true, value: { ...live } };
      const shell = conversation?.details.shells.find((each) => each.id === shellId);
      if (!shell) return failed({ kind: 'not_found' });
      return { ok: true, value: { output: shell.output ?? '', cut: false } };
    },
    async stopShell({ device }, { id }, shellId) {
      const problem = unreachable.get(device);
      if (problem) return failed({ kind: 'machine', problem });
      const conversation = conversations.get(id);
      const shell = conversation?.details.shells.find((each) => each.id === shellId);
      if (!shell) return failed({ kind: 'not_found' });
      if (!shell.canStop) return failed({ kind: 'cannot_stop' });
      shell.state = 'stopped';
      shell.endedAt = new Date().toISOString();
      tellAll();
      return done;
    },
    async readSubagent({ device }, { id }, subagentId) {
      const problem = unreachable.get(device);
      if (problem) return failed({ kind: 'machine', problem });
      const sub = conversations.get(id)?.subagents.get(subagentId);
      if (!sub) return failed({ kind: 'not_found' });
      return {
        ok: true,
        value: { items: [...sub.items], telemetry: sub.telemetry ? { ...sub.telemetry } : null },
      };
    },
  };

  return {
    runtime,
    agent: find,
    isRunning: (agentId: string) => agents.has(agentId),
    /** What a command opens or, for a string, writes. */
    opens,
    /** The commands of the user and the project. */
    added,
    /** Changes what an agent does, as a new turn. */
    set,
    /** Adds output to its terminal. */
    write(agentId: string, ...lines: string[]) {
      const agent = find(agentId);
      agent.lines.push(...lines);
      draw(agent);
    },
    /** Adds to its conversation, or changes what is there by its ID. */
    say(agentId: string, ...items: ConversationItem[]) {
      say(find(agentId), ...items);
      tellAll();
    },
    /** Every conversation takes this long to be read from now on. */
    setReadTime(ms: number, parts = 1) {
      readMs = ms;
      pieces = parts;
    },
    /** Its tool starts to keep conversations in another way. */
    hideConversation(agentId: string) {
      const id = find(agentId).seen.conversation?.id ?? '';
      conversations.set(id, {
        items: [],
        details: structuredClone(emptySessionDetails),
        shellOutputs: new Map(),
        subagents: new Map(),
        isUnreadable: true,
      });
      tellAll();
    },
    /** Sets live session details (background shells, subagents, telemetry) for an agent. */
    setDetails(agentId: string, details: SessionDetails) {
      const id = find(agentId).seen.conversation?.id ?? '';
      const existing = conversations.get(id);
      if (existing) existing.details = structuredClone(details);
      tellAll();
    },
    /** Sets live output returned when reading a background shell's output. */
    setShellOutput(agentId: string, shellId: string, output: string, cut = false) {
      const id = find(agentId).seen.conversation?.id ?? '';
      conversations.get(id)?.shellOutputs.set(shellId, { output, cut });
    },
    /** Sets a subagent's own conversation and optional telemetry. */
    setSubagentConversation(
      agentId: string,
      subagentId: string,
      items: ConversationItem[],
      telemetry: SessionTelemetry | null = null,
    ) {
      const id = find(agentId).seen.conversation?.id ?? '';
      conversations.get(id)?.subagents.set(subagentId, { items, telemetry });
    },
    shells,
    /** One that somebody started on the machine without the hub. */
    addOutside(
      machine: MachineAccess,
      terminal: string,
      seen: Partial<SeenAgent>,
      items: ConversationItem[] = [],
      details: SessionDetails = emptySessionDetails,
    ) {
      const id = crypto.randomUUID();
      conversations.set(id, {
        items,
        details: structuredClone(details),
        shellOutputs: new Map(),
        subagents: new Map(),
        isUnreadable: false,
      });
      turn += 1;
      agents.set(terminal, {
        host: { machine, session: null },
        launch: undefined,
        seen: {
          activity: 'waiting',
          turn,
          doing: null,
          tool: 'claude',
          folder: '/',
          startedAt: new Date().toISOString(),
          conversation: { id, claudeFolder: null },
          ...seen,
        },
        question: null,
        later: [],
        settings: { permissions: 'manual', model: 'Opus' },
        prompts: [],
        typed: '',
        lines: ['Started elsewhere.'],
        terminals: new Set(),
        size: undefined,
      });
      tellAll();
    },
    endedEarlier,
    attached,
    /** It exits by itself. */
    end,
    /** Undefined makes the machine answer again. */
    setUnreachable(device: string, problem?: MachineProblem) {
      if (problem) unreachable.set(device, problem);
      else unreachable.delete(device);
      if (problem)
        for (const each of [...agents.values(), ...shells.values()]) {
          if (each.host.machine.device === device) hangUp(each);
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
  { lines }: Pick<FakeAgent, 'lines'>,
  { columns, rows }: TerminalSize,
): TerminalScreen {
  const text = `\u001b[2J\u001b[H${lines.map((line) => line.slice(0, columns)).join('\r\n')}`;
  return { full: true, columns, rows, text };
}

const screenWith = (opened: Opened): AgentQuestion => ({
  ...{ id: crypto.randomUUID(), kind: 'screen', options: [], leftOut: [] },
  actions: [{ key: 'esc', label: 'Close' }],
  ...opened,
});

const done = { ok: true, value: undefined } as const;

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
