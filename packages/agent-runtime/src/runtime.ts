import type {
  AgentHost,
  AgentLaunch,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  ForwardedSocket,
  MachineExecutor,
  MachineResult,
  SeenAgent,
} from '@eng/core';
import { z } from 'zod';
import { oneLine, withoutKeys } from './clean-text';
import { agentProgram } from './program';
import { readQuestion } from './question';
import { type Answer, request } from './request';
import { exits, startCommand } from './start-script';
import { driveTerminal } from './terminal';

const lookEveryMs = 1_000;
const lookAgainMs = 5_000;
const answerMs = 4_000;
const endMs = 200;
const startMs = 40_000;
const appearMs = 15_000;
const reactMs = 1_500;

const createdSchema = z.object({ tab: z.object({ tab_id: z.string() }) });
const appliedSchema = z.object({
  layout: z.object({ root: z.object({ pane_id: z.string() }) }),
});
const readSchema = z.object({ read: z.object({ text: z.string() }) });
const explainedSchema = z.object({
  explain: z.object({ matched_rule: z.object({ state: z.string() }).nullable() }),
});
const snapshotSchema = z.object({
  snapshot: z.object({
    panes: z.array(z.object({ pane_id: z.string(), label: z.string().optional() })),
    agents: z.array(
      z.object({
        pane_id: z.string(),
        agent_status: z.enum(['idle', 'working', 'blocked', 'done', 'unknown']),
        state_change_seq: z.number(),
        terminal_title_stripped: z.string().optional(),
      }),
    ),
  }),
});

type Snapshot = z.infer<typeof snapshotSchema>['snapshot'];
type Status = Snapshot['agents'][number];

const activities = {
  idle: 'waiting',
  done: 'waiting',
  working: 'working',
  blocked: 'asking',
  unknown: 'unclear',
} as const;

interface Session {
  socket: Promise<MachineResult<ForwardedSocket>> | undefined;
  /** Counts what the hub started and ended there. */
  steps: number;
  /** Of agents that wait: which pane and turn were seen to show a prompt. */
  recognised: Set<string>;
}

/** Agents in sessions of herdr, one session for each workspace on each machine. */
export function createAgentRuntime({
  run,
  stream,
  forwardSocket,
}: Pick<MachineExecutor, 'run' | 'stream' | 'forwardSocket'>): AgentRuntime {
  const sessions = new Map<string, Session>();

  function sessionOf({ machine, session }: AgentHost): Session {
    const key = `${machine.id}/${session}`;
    const known = sessions.get(key);
    if (known) return known;
    const created = { socket: undefined, steps: 0, recognised: new Set<string>() };
    sessions.set(key, created);
    return created;
  }

  function open(host: AgentHost): Promise<MachineResult<ForwardedSocket>> {
    const session = sessionOf(host);
    if (session.socket) return session.socket;
    const opening = forwardSocket(host.machine, socketOf(host));
    session.socket = opening;
    const forget = () => {
      if (session.socket === opening) session.socket = undefined;
    };
    void opening.then((opened) => (opened.ok ? opened.value.closed.then(forget) : forget()));
    return opening;
  }

  /** Asks the session's server. Without one, no agent runs there. */
  async function ask(
    host: AgentHost,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<AgentResult<unknown> & { refusal?: string }> {
    const opened = await open(host);
    if (!opened.ok) return failed({ kind: 'machine', problem: opened.problem });
    const answer = await request(opened.value.path, method, params, answerMs);
    if (answer.ok) return { ok: true, value: answer.result };
    // The connection may look open for minutes after a machine went to sleep.
    if (answer.reason === 'silent') {
      sessionOf(host).socket = undefined;
      opened.value.close();
    }
    // A connection that ends looks like a server that does not run, which would mean that all
    // agents ended.
    const isLost =
      answer.reason === 'no_server' &&
      (await Promise.race([
        opened.value.closed.then(() => true),
        Bun.sleep(endMs).then(() => false),
      ]));
    return failedAsk(isLost ? { ok: false, reason: 'silent' } : answer);
  }

  async function snapshot(host: AgentHost): Promise<AgentResult<Snapshot>> {
    const answer = await ask(host, 'session.snapshot');
    if (answer.ok) return ready(snapshotSchema.parse(answer.value).snapshot);
    if (answer.problem.kind === 'not_running') return ready({ panes: [], agents: [] });
    return answer;
  }

  async function find(host: AgentHost, agentId: string): Promise<AgentResult<Status>> {
    const seen = await snapshot(host);
    if (!seen.ok) return seen;
    const status = statusesIn(seen.value).get(agentId);
    return status ? ready(status) : failed({ kind: 'not_running' });
  }

  /** herdr calls every screen it doesn't know idle, such as the one for signing in. */
  async function isRecognised(host: AgentHost, { pane_id, state_change_seq }: Status) {
    const { recognised } = sessionOf(host);
    const key = `${pane_id}/${state_change_seq}`;
    if (recognised.has(key)) return true;
    const answer = await ask(host, 'agent.explain', { target: pane_id });
    if (!answer.ok || !explainedSchema.parse(answer.value).explain.matched_rule) return false;
    for (const old of recognised) if (old.startsWith(`${pane_id}/`)) recognised.delete(old);
    recognised.add(key);
    return true;
  }

  async function look(host: AgentHost): Promise<AgentSighting> {
    const seen = await snapshot(host);
    if (!seen.ok) {
      const problem = seen.problem.kind === 'machine' ? seen.problem.problem : 'failed';
      return { ok: false, problem };
    }
    const agents = await Promise.all(
      [...statusesIn(seen.value)].map(async ([id, status]): Promise<[string, SeenAgent]> => {
        const activity = activities[status.agent_status];
        const isKnown = activity !== 'waiting' || (await isRecognised(host, status));
        const doing = oneLine(status.terminal_title_stripped ?? '');
        return [
          id,
          {
            activity: isKnown ? activity : 'unclear',
            turn: status.state_change_seq,
            // Until it has a task, the title is only its name.
            doing: doing === '' || doing === 'Claude Code' ? null : doing,
          },
        ];
      }),
    );
    return { ok: true, agents: new Map(agents) };
  }

  async function currentQuestion(host: AgentHost, agentId: string) {
    const status = await find(host, agentId);
    if (!status.ok) return status;
    const { pane_id, agent_status, state_change_seq } = status.value;
    if (agent_status !== 'blocked') return ready({ status: status.value, question: null });
    const read = await ask(host, 'pane.read', { pane_id, source: 'visible' });
    if (!read.ok) return read;
    const question = readQuestion(readSchema.parse(read.value).read.text, state_change_seq);
    return ready({ status: status.value, question });
  }

  /** Runs `work`, after which `watch` tells nothing that it saw before. */
  async function step<Value>(host: AgentHost, work: () => Promise<Value>): Promise<Value> {
    try {
      return await work();
    } finally {
      sessionOf(host).steps += 1;
    }
  }

  async function closePanes(host: AgentHost, agentId: string): Promise<AgentResult<void>> {
    const seen = await snapshot(host);
    if (!seen.ok) return seen;
    for (const { pane_id } of seen.value.panes.filter(({ label }) => label === agentId)) {
      const closed = await ask(host, 'pane.close', { pane_id });
      if (!closed.ok && closed.refusal !== 'pane_not_found') return closed;
    }
    return ready(undefined);
  }

  async function startNew(host: AgentHost, launch: AgentLaunch): Promise<AgentResult<void>> {
    const prepared = await run(host.machine, { ...startCommand(host, launch), timeoutMs: startMs });
    if (!prepared.ok) return failed({ kind: 'machine', problem: prepared.problem });
    const { exitCode, output } = prepared.value;
    if (exitCode === exits.noFolder) return failed({ kind: 'machine', problem: 'no_such_folder' });
    if (exitCode === exits.noClaude) return failed({ kind: 'no_claude' });
    if (exitCode !== 0) return failed({ kind: 'no_runner' });
    const [home = '', claude = '', has] = new TextDecoder().decode(output).split('\n');

    const { agentId } = launch;
    const running = await find(host, agentId);
    if (running.ok) return ready(undefined);
    // A restart of the server leaves an empty shell in its place.
    const cleared = await closePanes(host, agentId);
    if (!cleared.ok) return cleared;
    const created = await ask(host, 'workspace.create', {
      cwd: launch.folder,
      label: agentId,
      focus: false,
    });
    if (!created.ok) return created;
    const applied = await ask(host, 'layout.apply', {
      tab_id: createdSchema.parse(created.value).tab.tab_id,
      focus: false,
      root: {
        type: 'pane',
        label: agentId,
        cwd: launch.folder,
        env: {
          COLORTERM: 'truecolor',
          ...(launch.claudeFolder && { CLAUDE_CONFIG_DIR: `${home}/${launch.claudeFolder}` }),
        },
        command: [
          claude,
          ...claudeArguments(
            launch,
            `${home}/${launch.library}`,
            `${home}/${host.folder}/empty-mcp.json`,
            has === 'yes',
          ),
        ],
      },
    });
    if (!applied.ok) return applied;
    return waitUntilSeen(host, agentId, appliedSchema.parse(applied.value).layout.root.pane_id);
  }

  async function waitUntilSeen(
    host: AgentHost,
    agentId: string,
    paneId: string,
  ): Promise<AgentResult<void>> {
    const giveUpAt = performance.now() + appearMs;
    let isThere = false;
    while (performance.now() < giveUpAt) {
      const seen = await snapshot(host);
      if (!seen.ok) return seen;
      const status = statusesIn(seen.value).get(agentId);
      isThere = status !== undefined;
      // For its first seconds nobody can tell what it does.
      if (status && status.agent_status !== 'unknown') return ready(undefined);
      if (!seen.value.panes.some(({ pane_id }) => pane_id === paneId)) break;
      await Bun.sleep(200);
    }
    if (isThere) return ready(undefined);
    await closePanes(host, agentId);
    return failed({ kind: 'ended_at_once' });
  }

  return {
    start: (host, launch) => step(host, () => startNew(host, launch)),
    stop: (host, agentId) => step(host, () => closePanes(host, agentId)),

    async prompt(host, agentId, text) {
      const status = await find(host, agentId);
      if (!status.ok) return status;
      const { pane_id, agent_status } = status.value;
      if (agent_status === 'blocked') return failed({ kind: 'asking' });
      const isIdle = activities[agent_status] === 'waiting';
      if (agent_status === 'unknown' || (isIdle && !(await isRecognised(host, status.value)))) {
        return failed({ kind: 'unclear' });
      }
      const sent = await ask(host, 'agent.prompt', { target: pane_id, text: withoutKeys(text) });
      if (sent.ok) return ready(undefined);
      return sent.refusal === 'agent_blocked' ? failed({ kind: 'asking' }) : sent;
    },

    async question(host, agentId) {
      const found = await currentQuestion(host, agentId);
      return found.ok ? ready(found.value.question) : found;
    },

    async answer(host, agentId, { questionId, key }) {
      const found = await currentQuestion(host, agentId);
      if (!found.ok) return found;
      const { question, status } = found.value;
      const chosen = question?.options.find((option) => option.key === key);
      if (question?.id !== questionId || !chosen) return failed({ kind: 'other_question' });
      const pressed = await ask(host, 'pane.send_keys', { pane_id: status.pane_id, keys: [key] });
      if (!pressed.ok) return pressed;
      // It still counts as asking for a moment, and then the same question would show again.
      const giveUpAt = performance.now() + reactMs;
      while (performance.now() < giveUpAt) {
        const now = await find(host, agentId);
        if (!now.ok || now.value.state_change_seq !== status.state_change_seq) break;
        await Bun.sleep(100);
      }
      return ready(chosen.label);
    },

    /** Asking every second also shows that the machine is there, and can't miss an event. */
    watch(host, onSighting) {
      let isStopped = false;
      const wait = Promise.withResolvers<void>();
      async function keepLooking() {
        let told: AgentSighting | undefined;
        while (!isStopped) {
          const { steps } = sessionOf(host);
          let sighting = await look(host).catch(unreadable);
          // One lost packet is not a machine that went to sleep.
          if (!sighting.ok && told?.ok) sighting = await look(host).catch(unreadable);
          if (isStopped) return;
          if (steps === sessionOf(host).steps && !Bun.deepEquals(told, sighting)) {
            told = sighting;
            onSighting(sighting);
          }
          await Promise.race([Bun.sleep(sighting.ok ? lookEveryMs : lookAgainMs), wait.promise]);
        }
      }
      void keepLooking();
      return {
        stop() {
          isStopped = true;
          wait.resolve();
        },
      };
    },

    async openTerminal(host, agentId, { columns, rows }, onScreen) {
      const status = await find(host, agentId);
      if (!status.ok) return status;
      const running = await stream(host.machine, {
        program: agentProgram.program,
        args: [
          ...['--session', host.session, 'terminal', 'session', 'control', status.value.pane_id],
          ...['--takeover', '--cols', String(columns), '--rows', String(rows)],
        ],
      });
      if (!running.ok) return failed({ kind: 'machine', problem: running.problem });
      const { terminal, isAttached } = driveTerminal(running.value, onScreen, (key) =>
        ask(host, 'pane.send_keys', { pane_id: status.value.pane_id, keys: [key] }),
      );
      // Of two that attach, the later one stays. So this one has to be there before it counts.
      return (await isAttached) ? ready(terminal) : failed({ kind: 'not_running' });
    },
  };
}

/** Where herdr puts the socket of a named session, whatever its config file says. */
const socketOf = ({ session }: AgentHost) => `.config/herdr/sessions/${session}/herdr.sock`;

export function claudeArguments(
  { conversation, permissions, prompt }: AgentLaunch,
  library: string,
  mcpConfig: string,
  hasConversation: boolean,
): string[] {
  const settings = {
    permissions: {
      // Asking can't be switched off from inside the terminal either.
      disableBypassPermissionsMode: 'disable',
      // Skills have files of their own. With `--add-dir`, Claude first asks whether to trust the
      // folder, and every agent would wait there instead of starting.
      allow: [`Read(/${library}/**)`],
    },
  };
  return [
    ...['--permission-mode', permissions],
    ...['--settings', JSON.stringify(settings)],
    // SY-10: no external MCP servers, so an agent can't write to GitHub, GitLab or Jira unconfirmed.
    ...['--strict-mcp-config', '--mcp-config', mcpConfig],
    ...['--plugin-dir', library],
    ...['--append-system-prompt-file', `${library}/rules.md`],
    ...(hasConversation
      ? ['--resume', conversation]
      : ['--session-id', conversation, '--', withoutKeys(prompt)]),
  ];
}

/** By the ID of the agent. A pane without one is what is left of it. */
function statusesIn({ panes, agents }: Snapshot): Map<string, Status> {
  const labels = new Map(panes.map(({ pane_id, label }) => [pane_id, label]));
  return new Map(
    agents.flatMap((agent): [string, Status][] => {
      const label = labels.get(agent.pane_id);
      return label ? [[label, agent]] : [];
    }),
  );
}

const unreadable = (): AgentSighting => ({ ok: false, problem: 'failed' });

function ready<Value>(value: Value): { ok: true; value: Value } {
  return { ok: true, value };
}

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}

function failedAsk(answer: Answer & { ok: false }) {
  if (answer.reason === 'refused') {
    return { ...failed({ kind: 'machine', problem: 'failed' }), refusal: answer.code };
  }
  return failed(
    answer.reason === 'silent'
      ? { kind: 'machine', problem: 'no_answer' }
      : { kind: 'not_running' },
  );
}
