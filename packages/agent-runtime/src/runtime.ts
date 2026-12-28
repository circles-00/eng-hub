import type { AgentTool } from '@eng/contracts';
import type {
  AgentActivity,
  AgentHost,
  AgentLaunch,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  MachineExecutor,
  SeenAgent,
} from '@eng/core';
import { z } from 'zod';
import { oneLine, withoutKeys } from './clean-text';
import { type Asked, type Connection, connect } from './connection';
import { followConversation } from './conversation/follow';
import { findConversations } from './find-conversations';
import { createGuard, type Guard } from './guard';
import { holds, readInput, withoutOffer } from './input';
import { prepare, trust } from './prepare';
import { readQuestion } from './question';
import { openTerminal } from './terminal';
import { argumentsOf, toolNames } from './tools';

/** The labels by which the hub knows its own terminals. */
const ownLabels = { agent: 'agent', tool: 'tool' };
const lookEveryMs = 5_000;
/** The user can begin another conversation without a new turn. */
const lookUpEveryMs = 10_000;
const settleMs = 150;
const answerMs = 4_000;
/** It waits a few seconds until nobody types. */
const sendMs = 75_000;
const keysMs = 15_000;
const interruptMs = 5_000;
const appearMs = 20_000;
const reactMs = 3_000;
const lookAtScreenMs = 50;
const keysAtOnce = 500;
const longestSaid = 1_000;

const statusSchema = z.object({
  app: z.string().optional(),
  state: z.string(),
  msg: z.string().optional(),
  title: z.string().optional(),
});
const terminalSchema = z.object({
  address: z.string(),
  labels: z.record(z.string(), z.string()),
  cwd: z.string(),
  state: z.string(),
  created_ms: z.number(),
  title: z.string().nullish(),
  turn: z.number().default(0),
  status: statusSchema.nullish(),
  records: z.record(z.string(), statusSchema).nullish(),
  foreground: z
    .object({ name: z.string().nullish(), pid: z.number().nullish(), cwd: z.string().nullish() })
    .nullish(),
});
const listSchema = z.object({ terminals: z.array(terminalSchema) });
const readSchema = z.object({ text: z.string() });
const putSchema = z.object({ path: z.string() });
const sentSchema = z.object({ started: z.boolean().nullable() });
const subscribedSchema = z.object({ channel: z.number() });

type Terminal = z.infer<typeof terminalSchema>;

interface Session {
  connection: Promise<AgentResult<Connection>> | undefined;
  /** Counts what the hub started and ended there. */
  steps: number;
  /** By process: its conversation, and the turn and time in which that was looked up. */
  conversations: Map<number, { turn: number; at: number; found: SeenAgent['conversation'] }>;
}

/** Agents in sessions of herdr-core. Each workspace has one on each machine. */
export function createAgentRuntime(
  machines: Pick<MachineExecutor, 'run' | 'stream'>,
): AgentRuntime {
  const sessions = new Map<string, Session>();
  const guards = new Map<string, Guard>();

  function sessionOf({ machine, session }: AgentHost): Session {
    const key = `${machine.id}/${session ?? ''}`;
    const known = sessions.get(key);
    if (known) return known;
    const created: Session = { connection: undefined, steps: 0, conversations: new Map() };
    sessions.set(key, created);
    return created;
  }

  /** The same for all workspaces that reach a terminal. */
  function guardOf({ machine, session }: AgentHost, agentId: string): Guard {
    const key = JSON.stringify([machine.device, machine.login?.user, session, agentId]);
    const guard = guards.get(key) ?? createGuard();
    guards.set(key, guard);
    return guard;
  }

  function open(host: AgentHost, mayStart = false): Promise<AgentResult<Connection>> {
    const session = sessionOf(host);
    if (session.connection) return session.connection;
    const opening = connect(machines, host, mayStart);
    session.connection = opening;
    const forget = () => {
      if (session.connection === opening) session.connection = undefined;
    };
    void opening.then((opened) => (opened.ok ? opened.value.closed.then(forget) : forget()));
    return opening;
  }

  async function ask(
    host: AgentHost,
    method: string,
    params: Record<string, unknown> = {},
    limitMs = answerMs,
  ): Promise<Asked> {
    const opened = await open(host);
    if (!opened.ok) return opened;
    const answer = await opened.value.ask(method, params, limitMs);
    // The connection may look open for minutes after a machine went to sleep.
    if (!answer.ok && !('refusal' in answer)) opened.value.close();
    return answer;
  }

  async function list(host: AgentHost, all = false): Promise<AgentResult<Terminal[]>> {
    const answer = await ask(host, 'terminal.list', { all });
    if (answer.ok) return ready(listSchema.parse(answer.value).terminals.filter(isHere));
    return answer.problem.kind === 'not_running' ? ready([]) : answer;
  }

  async function find(host: AgentHost, agentId: string): Promise<AgentResult<Terminal>> {
    const listed = await list(host);
    if (!listed.ok) return listed;
    const terminal = listed.value.find((each) => idOf(host, each) === agentId);
    return terminal ? ready(terminal) : failed({ kind: 'not_running' });
  }

  /** Looks up those that are new or have done something since, and the others now and then. */
  async function lookUp(host: AgentHost, terminals: readonly Terminal[]): Promise<void> {
    const { conversations } = sessionOf(host);
    const at = performance.now();
    const wanted = terminals.flatMap((terminal) => {
      const tool = toolOf(terminal);
      const pid = terminal.foreground?.pid;
      if (!tool || !pid || !terminal.status) return [];
      const known = conversations.get(pid);
      const isKnown = known?.found && known.turn === terminal.turn && at - known.at < lookUpEveryMs;
      return isKnown ? [] : [{ tool, pid, terminal }];
    });
    if (wanted.length === 0) return;
    const found = await findConversations(machines, host.machine, wanted);
    for (const { pid, terminal } of wanted) {
      const before = conversations.get(pid)?.found ?? null;
      conversations.set(pid, { turn: terminal.turn, at, found: found.get(pid) ?? before });
    }
    const running = new Set(terminals.map(({ foreground }) => foreground?.pid));
    for (const pid of conversations.keys()) if (!running.has(pid)) conversations.delete(pid);
  }

  async function look(host: AgentHost): Promise<AgentSighting> {
    const listed = await list(host);
    if (!listed.ok) {
      const { problem } = listed;
      return { ok: false, problem: problem.kind === 'machine' ? problem.problem : 'failed' };
    }
    await lookUp(host, listed.value);
    const { conversations } = sessionOf(host);
    const agents = new Map<string, SeenAgent>();
    for (const terminal of listed.value) {
      const id = idOf(host, terminal);
      const tool = toolOf(terminal);
      if (!id || !tool) continue;
      agents.set(id, {
        activity: activityOf(terminal),
        turn: terminal.turn,
        doing: doingOf(terminal),
        tool,
        folder: terminal.foreground?.cwd ?? terminal.cwd,
        startedAt: new Date(terminal.created_ms).toISOString(),
        conversation: conversations.get(terminal.foreground?.pid ?? 0)?.found ?? null,
      });
    }
    return { ok: true, agents };
  }

  async function screenOf(host: AgentHost, { address }: Terminal): Promise<AgentResult<string>> {
    const read = await ask(host, 'terminal.read', { terminal: address });
    return read.ok ? ready(readSchema.parse(read.value).text) : read;
  }

  /** Only for who has the turn at its guard. */
  async function currentQuestion(host: AgentHost, agentId: string) {
    const found = await find(host, agentId);
    if (!found.ok) return found;
    const { address, created_ms, turn } = found.value;
    let shown = null;
    if (activityOf(found.value) === 'asking') {
      const screen = await screenOf(host, found.value);
      if (!screen.ok) return screen;
      shown = readQuestion(screen.value);
    }
    const question = guardOf(host, agentId).see(shown, `${created_ms}/${turn}`);
    return ready({ address, question });
  }

  /** Makes sure that nothing of a prompt stays in the box, where the next one would join it. */
  async function settlePrompt(
    host: AgentHost,
    terminal: Terminal,
    tool: AgentTool,
    text: string,
  ): Promise<AgentResult<void>> {
    const giveUpAt = performance.now() + reactMs;
    let left: string;
    do {
      const screen = await screenOf(host, terminal);
      if (!screen.ok) return screen;
      const input = readInput(tool, screen.value);
      if (!input || !holds(input.text, text)) return ready(undefined);
      left = input.text;
      await Bun.sleep(lookAtScreenMs);
    } while (performance.now() < giveUpAt);
    for (let count = Math.max(left.length, text.length); count > 0; count -= keysAtOnce) {
      const keys = Array.from({ length: Math.min(count, keysAtOnce) }, () => 'backspace');
      const erased = await ask(host, 'terminal.keys', { terminal: terminal.address, keys }, keysMs);
      if (!erased.ok) return erased;
    }
    return failed({ kind: 'not_taken' });
  }

  /** Runs `work`, after which `watch` tells nothing that it saw before. */
  async function step<Value>(host: AgentHost, work: () => Promise<Value>): Promise<Value> {
    try {
      return await work();
    } finally {
      sessionOf(host).steps += 1;
    }
  }

  async function end(host: AgentHost, agentId: string): Promise<AgentResult<void>> {
    const listed = await list(host, true);
    if (!listed.ok) return listed;
    for (const terminal of listed.value.filter((each) => idOf(host, each) === agentId)) {
      const { address } = terminal;
      if (terminal.state === 'live') {
        const killed = await ask(host, 'terminal.kill', { terminal: address }, keysMs);
        if (!killed.ok && !isGone(killed)) return killed;
      }
      const removed = await ask(host, 'terminal.rm', { terminal: address });
      if (!removed.ok && !isGone(removed)) return removed;
    }
    return ready(undefined);
  }

  async function startNew(host: AgentHost, launch: AgentLaunch): Promise<AgentResult<void>> {
    const { agentId, tool, folder } = launch;
    const prepared = await prepare(machines, host, launch);
    if (!prepared.ok) return prepared;
    const running = await find(host, agentId);
    if (running.ok) return ready(undefined);
    if (running.problem.kind !== 'not_running') return running;
    const opened = await open(host, true);
    if (!opened.ok) return opened;
    // What is left of it from an earlier time.
    const cleared = await end(host, agentId);
    if (!cleared.ok) return cleared;
    const { program, path, claudeFolder } = prepared.value;
    const started = await ask(
      host,
      'terminal.run',
      {
        argv: [program, ...argumentsOf[tool](launch, prepared.value, trust(folder))],
        cwd: folder,
        env: {
          PATH: path,
          COLORTERM: 'truecolor',
          ...(claudeFolder && { CLAUDE_CONFIG_DIR: claudeFolder }),
        },
        labels: { [ownLabels.agent]: agentId, [ownLabels.tool]: tool },
        no_parent: true,
        no_notify: true,
      },
      keysMs,
    );
    if (!started.ok) return started;
    return waitUntilReady(host, launch);
  }

  /** For its first seconds nobody can tell what it does. */
  async function waitUntilReady(
    host: AgentHost,
    { agentId, tool }: AgentLaunch,
  ): Promise<AgentResult<void>> {
    const giveUpAt = performance.now() + appearMs;
    while (performance.now() < giveUpAt) {
      const listed = await list(host, true);
      if (!listed.ok) return listed;
      const terminal = listed.value.find((each) => idOf(host, each) === agentId);
      if (terminal?.state !== 'live') {
        const screen = terminal ? await screenOf(host, terminal) : undefined;
        await end(host, agentId);
        const said = screen?.ok ? screen.value.trim().slice(-longestSaid) : '';
        return failed({ kind: 'ended_at_once', tool, said });
      }
      if (activityOf(terminal) !== 'unclear') break;
      await Bun.sleep(200);
    }
    return ready(undefined);
  }

  /** Does something with a terminal, which may be gone by then. */
  async function act(
    host: AgentHost,
    agentId: string,
    method: string,
    params: Record<string, unknown>,
    limitMs: number,
  ): Promise<Asked> {
    const found = await find(host, agentId);
    if (!found.ok) return found;
    const done = await ask(host, method, { terminal: found.value.address, ...params }, limitMs);
    return isGone(done) ? failed({ kind: 'not_running' }) : done;
  }

  return {
    start: (host, launch) => step(host, () => startNew(host, launch)),
    stop: (host, agentId) => step(host, () => end(host, agentId)),

    prompt(host, agentId, text) {
      const guard = guardOf(host, agentId);
      return guard.promptInTurn(async () => {
        const found = await find(host, agentId);
        if (!found.ok) return found;
        const activity = activityOf(found.value);
        if (activity === 'asking' || activity === 'unclear') return failed({ kind: activity });
        const tool = toolOf(found.value);
        const screen = await screenOf(host, found.value);
        if (!screen.ok) return screen;
        if (tool && readInput(tool, screen.value)?.isShell) return failed({ kind: 'in_shell' });
        const typed = withoutOffer(withoutKeys(text));
        const params = { terminal: found.value.address, text: typed };
        const sent = await ask(host, 'terminal.send', params, sendMs);
        if (sent.ok) {
          // One that was at work says nothing about this prompt.
          const isTaken = activity === 'waiting' && sentSchema.parse(sent.value).started;
          if (isTaken || !tool) return ready(undefined);
          return guard.inTurn(() => settlePrompt(host, found.value, tool, typed));
        }
        if (isGone(sent)) return failed({ kind: 'not_running' });
        return 'refusal' in sent && sent.refusal === 'blocked' ? failed({ kind: 'asking' }) : sent;
      });
    },

    interrupt(host, agentId) {
      const guard = guardOf(host, agentId);
      return guard.inTurn(async () => {
        // It takes a question away, and an answer must not come after that.
        guard.close();
        const seconds = interruptMs / 1_000;
        const params = { timeout: seconds };
        const stopped = await act(host, agentId, 'terminal.interrupt', params, keysMs);
        return stopped.ok ? ready(undefined) : stopped;
      });
    },

    async attach(host, agentId, { name, content }) {
      const data = Buffer.from(content).toString('base64');
      const put = await act(host, agentId, 'terminal.put', { name: fileName(name), data }, sendMs);
      return put.ok ? ready(putSchema.parse(put.value).path) : put;
    },

    question: (host, agentId) =>
      guardOf(host, agentId).inTurn(async () => {
        const found = await currentQuestion(host, agentId);
        return found.ok ? ready(found.value.question) : found;
      }),

    answer(host, agentId, { questionId, key }) {
      const guard = guardOf(host, agentId);
      return guard.inTurn(async () => {
        await guard.untilQuiet();
        const found = await currentQuestion(host, agentId);
        if (!found.ok) return found;
        const { question, address } = found.value;
        const chosen = question?.options.find((option) => option.key === key);
        if (question?.id !== questionId || !chosen) return failed({ kind: 'other_question' });
        guard.close();
        const params = { terminal: address, keys: [key] };
        const pressed = await ask(host, 'terminal.keys', params, keysMs);
        if (!pressed.ok) return pressed;
        // The next question can look the same, so it is known only by the change to it.
        const giveUpAt = performance.now() + reactMs;
        while (guard.isMovingOn() && performance.now() < giveUpAt) {
          await Bun.sleep(lookAtScreenMs);
          await currentQuestion(host, agentId);
        }
        return ready(chosen.label);
      });
    },

    /** Looks after every event, and every few seconds, which shows that the machine is there. */
    watch(host, onSighting) {
      let isStopped = false;
      let told: AgentSighting | undefined;
      let heard = Promise.withResolvers<void>();
      let listeningOn: Connection | undefined;

      async function listen() {
        const opened = await open(host);
        if (!opened.ok || opened.value === listeningOn) return;
        const subscribed = await ask(host, 'events.subscribe');
        if (!subscribed.ok) return;
        listeningOn = opened.value;
        opened.value.listen(subscribedSchema.parse(subscribed.value).channel, () =>
          heard.resolve(),
        );
      }

      async function keepLooking() {
        while (!isStopped) {
          const { steps } = sessionOf(host);
          heard = Promise.withResolvers();
          await listen();
          let sighting = await look(host);
          // One lost packet is not a machine that went to sleep.
          if (!sighting.ok && told?.ok) sighting = await look(host);
          if (isStopped) return;
          if (steps === sessionOf(host).steps && !Bun.deepEquals(told, sighting)) {
            told = sighting;
            onSighting(sighting);
          }
          await Promise.race([Bun.sleep(lookEveryMs), heard.promise]);
          // Some change their title many times a second.
          await Bun.sleep(settleMs);
        }
      }
      void (async () => {
        while (!isStopped) {
          await keepLooking().catch(() => {
            if (!isStopped && told?.ok !== false) onSighting({ ok: false, problem: 'failed' });
            told = { ok: false, problem: 'failed' };
          });
          await Bun.sleep(lookEveryMs);
        }
      })();
      return {
        stop() {
          isStopped = true;
          heard.resolve();
        },
      };
    },

    async openTerminal(host, agentId, size, onScreen) {
      const found = await find(host, agentId);
      if (!found.ok) return found;
      const opened = await open(host);
      if (!opened.ok) return opened;
      const terminal = await openTerminal(opened.value, found.value.address, size, onScreen);
      if (!terminal.ok) return terminal;
      const { press, paste, close } = terminal.value;
      const guard = guardOf(host, agentId);
      return ready({
        ...terminal.value,
        press: (keys) => guard.type(() => press(keys)),
        paste: (text) => guard.type(() => paste(text)),
        // What was typed before goes first.
        close: () => void guard.inTurn(async () => close()),
      });
    },

    async endEarlier(machine, conversation) {
      const ended = await machines.run(machine, {
        program: '/bin/sh',
        args: ['-c', endScript, 'sh', conversation],
        timeoutMs: keysMs,
      });
      if (!ended.ok) return failed({ kind: 'machine', problem: ended.problem });
      return ended.value.exitCode === 0
        ? ready(undefined)
        : failed({ kind: 'machine', problem: 'failed' });
    },

    follow: (machine, place, onSighting) =>
      followConversation(machines, machine, place, onSighting),
  };
}

/** The hub made up the name of the conversation, so nothing else was started with these words. */
const endScript = `
words="(session-id|resume) $1"
waited=0
while :; do
  pkill -f -- "$words"
  case $? in 0) ;; 1) exit 0 ;; *) exit 1 ;; esac
  [ "$waited" -lt 50 ] || exit 1
  sleep 0.1
  waited=$((waited + 1))
done
`;

/** Another machine that is connected to this one shows its own terminals here too. */
const isHere = ({ address }: Terminal) => !address.includes('/');

/** Its own ID for one of the hub, and the name of its terminal for others. */
const idOf = ({ session }: AgentHost, { labels, address }: Terminal) =>
  session === null ? address : labels[ownLabels.agent];

/** One of the hub is known before it has told anything. */
const toolOf = ({ status, foreground, labels }: Terminal) =>
  toolNames[status?.app ?? ''] ??
  Object.values(toolNames).find(
    (tool) => tool === foreground?.name || tool === labels[ownLabels.tool],
  );

function activityOf({ status, records }: Terminal): AgentActivity {
  if ([status, ...Object.values(records ?? {})].some((each) => each?.state === 'blocked')) {
    return 'asking';
  }
  if (status?.state === 'working') return 'working';
  return status?.state === 'idle' || status?.state === 'done' ? 'waiting' : 'unclear';
}

/**
 * The title of the terminal turns with a spinner, and until there is a task it is only a name.
 * Codex adds what it waits for in front of the task, and its folder behind it.
 */
function doingOf({ status, title }: Terminal): string | null {
  if (status?.state === 'error' && status.msg) return oneLine(status.msg);
  const [task = ''] = (title ?? '')
    .split(' | ')
    .filter((part) => !part.endsWith('Action Required'));
  const text = oneLine(status?.title ?? task.replace(/^[^\p{L}\p{N}]+/u, ''));
  return text === '' || /^(claude( code)?|codex|antigravity|agy)$/i.test(text) ? null : text;
}

const isGone = (answer: Asked) =>
  !answer.ok && 'refusal' in answer && ['not_found', 'finished'].includes(answer.refusal);

/** Of a path, and without what a folder or a prompt could take for something else. */
const fileName = (name: string) =>
  name
    .replace(/^.*[\\/]/, '')
    .replaceAll(/[^\p{L}\p{N}._-]+/gu, '-')
    .slice(-100) || 'file';

function ready<Value>(value: Value): { ok: true; value: Value } {
  return { ok: true, value };
}

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
