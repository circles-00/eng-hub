import {
  type AgentPermissions,
  type AgentTool,
  arrangementSchema,
  typedText,
} from '@eng/contracts';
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
import { readAttachment, removeAttachments, writeAttachment } from './attachments';
import { oneLine, withoutFaint } from './clean-text';
import { readCommands } from './commands';
import { type Asked, type Connection, connect } from './connection';
import {
  readShellOutput,
  readSubagentConversation,
  stopBackgroundShell,
} from './conversation/details';
import { followConversation } from './conversation/follow';
import { findConversations } from './find-conversations';
import { createGuard, type Guard } from './guard';
import { drawnSince, holds, isPending, readInput, withoutOffer } from './input';
import { prepare, trust } from './prepare';
import { type OnScreen, optionAt, readOnScreen } from './question';
import { codexModes, leavesPlan, readKeptSettings, readShownSettings } from './settings';
import { runningIn, runningNow } from './shells';
import { openTerminal, readDrawnScreen, watchTerminal } from './terminal';
import { argumentsOf, toolNames } from './tools';

/** The labels by which the hub knows its own terminals. */
const ownLabels = { agent: 'agent', tool: 'tool', shell: 'shell' };
/** Where the session keeps how the hub arranged its terminals. */
const arrangementName = 'eng-arrangement';
/** Until somebody looks at it. */
const firstSize = { cols: 120, rows: 40 };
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
/** A command draws what it says soon, or opens something. */
const drawMs = 1_500;
/** `agy` joins what it gets before it reads, so the next one waits for that. */
const absorbMs = 30_000;
/** More than any tool has. */
const mostModes = 8;

/** Makes a tool read what it was sent in the middle of its turn. Codex does that by itself. */
const forceKeys: Readonly<Record<AgentTool, string | null>> = {
  claude: 'ctrl+enter',
  codex: null,
  agy: 'alt+m',
};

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
  /** Null for a moment, while it is being created. */
  pid: z.number().nullable(),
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
const sentSchema = z.object({ started: z.boolean().nullable() });
const keptSchema = z.object({ value: z.unknown(), version: z.number() });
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
  /** Codex only tells its mode with its next turn. */
  const permitted = new WeakMap<Guard, { permissions: AgentPermissions; turn: number }>();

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

  async function open(host: AgentHost, mayStart = false): Promise<AgentResult<Connection>> {
    const session = sessionOf(host);
    if (session.connection) {
      const opened = await session.connection;
      const isFinal = opened.ok || opened.problem.kind !== 'not_running' || !mayStart;
      // That attempt was one that may not start it.
      return isFinal ? opened : open(host, mayStart);
    }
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
      // The user may run a tool in a shell too.
      if (!id || !tool || terminal.labels[ownLabels.shell]) continue;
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
    const activity = activityOf(found.value);
    const screen = await screenOf(host, found.value);
    if (!screen.ok) return screen;
    const isAsking = activity === 'asking' || activity === 'unclear';
    const onScreen = readOnScreen(toolOf(found.value), isAsking, screen.value);
    const question = guardOf(host, agentId).see(onScreen?.shown ?? null, `${created_ms}/${turn}`);
    return ready({ address, question, onScreen });
  }

  const pressKeys = (host: AgentHost, address: string, keys: readonly string[]) =>
    ask(host, 'terminal.keys', { terminal: address, keys }, keysMs);

  /** Moves to an option, and takes it only once the tool points at it. */
  async function choose(
    host: AgentHost,
    agentId: string,
    address: string,
    { dialog }: OnScreen,
    index: number,
  ): Promise<AgentResult<void>> {
    const wanted = dialog?.options[index];
    if (!dialog || !wanted) return failed({ kind: 'other_question' });
    const steps = index - dialog.pointsAt;
    const arrows = Array.from({ length: Math.abs(steps) }, () => (steps < 0 ? 'up' : 'down'));
    if (arrows.length > 0) {
      const moved = await pressKeys(host, address, arrows);
      if (!moved.ok) return moved;
    }
    const giveUpAt = performance.now() + reactMs;
    do {
      const now = await currentQuestion(host, agentId);
      if (!now.ok) return now;
      const at = now.value.onScreen?.dialog;
      const pointed = at?.options[at.pointsAt];
      if (at && pointed && Bun.deepEquals(pointed, wanted)) {
        const taken = await pressKeys(host, address, [pointed.opensMore ? 'enter' : at.takes]);
        return taken.ok ? ready(undefined) : taken;
      }
      await Bun.sleep(lookAtScreenMs);
    } while (performance.now() < giveUpAt);
    return failed({ kind: 'other_question' });
  }

  /** What was answered goes away or changes. Otherwise it is there to be answered again. */
  async function settleAnswer(host: AgentHost, agentId: string): Promise<void> {
    const guard = guardOf(host, agentId);
    const giveUpAt = performance.now() + reactMs;
    while (guard.isMovingOn() && performance.now() < giveUpAt) {
      await Bun.sleep(lookAtScreenMs);
      await currentQuestion(host, agentId);
    }
  }

  /** What somebody typed in its box, without what the tool suggests there. */
  async function readTyped(
    host: AgentHost,
    { address }: Terminal,
    tool: AgentTool,
  ): Promise<AgentResult<string>> {
    const opened = await open(host);
    if (!opened.ok) return opened;
    const drawn = await readDrawnScreen(opened.value, address);
    if (!drawn.ok) return drawn;
    const input = readInput(tool, withoutFaint(drawn.value));
    return input ? ready(input.text) : failed({ kind: 'unclear' });
  }

  /** The state in which it takes a prompt, or why it does not. */
  async function readyForPrompt(host: AgentHost, agentId: string) {
    const found = await find(host, agentId);
    if (!found.ok) return found;
    const terminal = found.value;
    const activity = activityOf(terminal);
    if (activity === 'asking' || activity === 'unclear') return failed({ kind: activity });
    const screen = await screenOf(host, terminal);
    if (!screen.ok) return screen;
    const tool = toolOf(terminal);
    if (!tool) return ready({ terminal, activity, tool, screen: screen.value });
    if (readOnScreen(tool, false, screen.value)) return failed({ kind: 'showing' });
    const input = readInput(tool, screen.value);
    if (!input) return failed({ kind: 'unclear' });
    if (input.isShell) return failed({ kind: 'in_shell' });
    if (input.text !== '') {
      const typed = await readTyped(host, terminal, tool);
      if (!typed.ok) return typed;
      if (typed.value !== '') return failed({ kind: 'has_text' });
    }
    return ready({ terminal, activity, tool, screen: screen.value });
  }

  /** Types it and presses Enter, unless the tool does something else by then. */
  async function type(
    host: AgentHost,
    { address, status }: Terminal,
    text: string,
    onlyWaiting: boolean,
  ): Promise<AgentResult<boolean | null>> {
    const isIdle = onlyWaiting && status?.state === 'idle';
    const params = { terminal: address, text, ...(isIdle && { if: 'idle' }) };
    const sent = await ask(host, 'terminal.send', params, sendMs);
    if (sent.ok) return ready(sentSchema.parse(sent.value).started);
    if (isGone(sent)) return failed({ kind: 'not_running' });
    if (!('refusal' in sent)) return failed({ kind: 'unsure' });
    if (sent.refusal === 'blocked') return failed({ kind: 'asking' });
    return sent.refusal === 'status_mismatch' ? failed({ kind: 'working' }) : sent;
  }

  /** What a command wrote on the screen. Claude keeps that in the conversation too. */
  async function readDrawn(
    host: AgentHost,
    terminal: Terminal,
    tool: AgentTool,
    before: string,
  ): Promise<string | null> {
    const giveUpAt = performance.now() + drawMs;
    let last: string | null = null;
    while (performance.now() < giveUpAt) {
      await Bun.sleep(settleMs);
      const screen = await screenOf(host, terminal);
      if (!screen.ok || readOnScreen(tool, false, screen.value)) return null;
      const drawn = drawnSince(tool, before, screen.value);
      if (drawn !== null && drawn === last) return drawn;
      last = drawn;
    }
    return last;
  }

  /** Makes it read what it has now, if it is still at work. Harmless on a question. */
  async function force(
    host: AgentHost,
    agentId: string,
    tool: AgentTool,
  ): Promise<AgentResult<void>> {
    const key = forceKeys[tool];
    if (!key) return ready(undefined);
    const found = await find(host, agentId);
    if (!found.ok) return found;
    if (activityOf(found.value) !== 'working') return ready(undefined);
    const pressed = await pressKeys(host, found.value.address, [key]);
    return pressed.ok ? ready(undefined) : pressed;
  }

  async function untilRead(host: AgentHost, terminal: Terminal) {
    const giveUpAt = performance.now() + absorbMs;
    while (performance.now() < giveUpAt) {
      const screen = await screenOf(host, terminal);
      if (!screen.ok || !isPending(screen.value)) return;
      await Bun.sleep(settleMs);
    }
  }

  /** Whether Claude has the mode in which it never asks, which only the way it was started tells. */
  async function hasUnlimitedMode({ machine }: AgentHost, { foreground, cwd }: Terminal) {
    const asked = await machines.run(machine, {
      program: '/bin/sh',
      args: ['-c', limitedScript, 'sh', `${foreground?.pid ?? ''}`, foreground?.cwd ?? cwd],
      timeoutMs: keysMs,
    });
    return !asked.ok || asked.value.exitCode !== 0;
  }

  /** Goes through the modes of a tool, one key at a time, until it shows the wanted one. */
  async function cycleModes(
    host: AgentHost,
    terminal: Terminal,
    tool: AgentTool,
    wanted: AgentPermissions,
  ): Promise<AgentResult<void>> {
    const modeNow = async () => {
      const screen = await screenOf(host, terminal);
      return screen.ok ? ready(readShownSettings(tool, screen.value).permissions) : screen;
    };
    const first = await modeNow();
    if (!first.ok) return first;
    if (first.value === null) return failed({ kind: 'unclear' });
    let now = first.value;
    const comesAfterPlan = tool === 'claude' && (await hasUnlimitedMode(host, terminal));
    if (comesAfterPlan && leavesPlan(now, wanted)) return failed({ kind: 'passes_anything' });
    async function goTo(mode: typeof now): Promise<AgentResult<boolean>> {
      for (let count = 0; count < mostModes && now !== mode; count += 1) {
        if (comesAfterPlan && now === 'plan') return ready(false);
        const pressed = await pressKeys(host, terminal.address, ['shift+tab']);
        if (!pressed.ok) return pressed;
        const before = now;
        const giveUpAt = performance.now() + reactMs;
        while (now === before && performance.now() < giveUpAt) {
          await Bun.sleep(lookAtScreenMs);
          const seen = await modeNow();
          if (!seen.ok) return seen;
          now = seen.value ?? now;
        }
        if (now === before) return ready(false);
      }
      return ready(now === mode);
    }
    const reached = await goTo(wanted);
    if (!reached.ok) return reached;
    if (reached.value) return ready(undefined);
    await goTo(first.value);
    return failed({ kind: 'not_changed' });
  }

  /** Chooses from the list that Codex has for this, and looks there again whether it did. */
  async function chooseCodexMode(
    host: AgentHost,
    agentId: string,
    terminal: Terminal,
    permissions: Exclude<AgentPermissions, 'plan'>,
  ): Promise<AgentResult<void>> {
    const wanted = codexModes[permissions];
    async function openModes(): Promise<AgentResult<OnScreen>> {
      const sent = await type(host, terminal, '/permissions', true);
      if (!sent.ok) return sent;
      const giveUpAt = performance.now() + reactMs;
      while (performance.now() < giveUpAt) {
        const now = await currentQuestion(host, agentId);
        if (!now.ok) return now;
        const { onScreen } = now.value;
        if (onScreen?.dialog?.options.some(({ label }) => label === wanted)) return ready(onScreen);
        await Bun.sleep(lookAtScreenMs);
      }
      return failed({ kind: 'not_changed' });
    }
    const optionIn = ({ dialog }: OnScreen) =>
      dialog?.options.findIndex(({ label }) => label === wanted) ?? -1;
    async function close() {
      const now = await currentQuestion(host, agentId);
      if (now.ok && now.value.onScreen) await pressKeys(host, terminal.address, ['esc']);
    }
    const opened = await openModes();
    if (!opened.ok) {
      await close();
      return opened;
    }
    const chosen = await choose(
      host,
      agentId,
      terminal.address,
      opened.value,
      optionIn(opened.value),
    );
    await Bun.sleep(settleMs);
    if (!chosen.ok) {
      await close();
      return chosen;
    }
    const again = await openModes();
    const isSet = again.ok && again.value.dialog?.options[optionIn(again.value)]?.isCurrent;
    await close();
    return isSet ? ready(undefined) : failed({ kind: 'not_changed' });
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
      const erased = await pressKeys(host, terminal.address, keys);
      if (!erased.ok) return erased;
    }
    return failed({ kind: 'not_taken' });
  }

  async function homeOn({ machine }: AgentHost): Promise<string | null> {
    const args = ['-c', 'printf %s "$HOME"'];
    const asked = await machines.run(machine, { program: '/bin/sh', args });
    return asked.ok ? new TextDecoder().decode(asked.value.output) || null : null;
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
    const { agentId, tool } = launch;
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
    const { program, path, claudeFolder, xdgRuntimeDir, dbusAddress, resolvedFolder } =
      prepared.value;
    const effectiveLaunch = { ...launch, folder: resolvedFolder };
    const started = await ask(
      host,
      'terminal.run',
      {
        argv: [
          program,
          ...argumentsOf[tool](effectiveLaunch, prepared.value, trust(resolvedFolder)),
        ],
        cwd: resolvedFolder,
        env: {
          PATH: path,
          COLORTERM: 'truecolor',
          ...(claudeFolder && { CLAUDE_CONFIG_DIR: claudeFolder }),
          ...(xdgRuntimeDir && { XDG_RUNTIME_DIR: xdgRuntimeDir }),
          ...(dbusAddress && { DBUS_SESSION_BUS_ADDRESS: dbusAddress }),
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
        const place = await readyForPrompt(host, agentId);
        if (!place.ok) return place;
        const { terminal, activity, tool, screen } = place.value;
        if (activity === 'working') return failed({ kind: 'working' });
        const typed = withoutOffer(typedText(text));
        const sent = await type(host, terminal, typed, true);
        if (!sent.ok) return sent;
        if (sent.value || !tool) return ready(null);
        const settled = await guard.inTurn(() => settlePrompt(host, terminal, tool, typed));
        if (!settled.ok) return settled;
        const isCommand = typed.startsWith('/') && tool !== 'claude';
        return ready(isCommand ? await readDrawn(host, terminal, tool, screen) : null);
      });
    },

    steer(host, agentId, texts) {
      const guard = guardOf(host, agentId);
      return guard.promptInTurn(async () => {
        let taken = 0;
        let tool: AgentTool | undefined;
        let problem: AgentProblem | null = null;
        for (const text of texts) {
          const place = await readyForPrompt(host, agentId);
          if (!place.ok) {
            problem = place.problem;
            break;
          }
          const { terminal } = place.value;
          tool = place.value.tool;
          const typed = withoutOffer(typedText(text));
          const sent = await type(host, terminal, typed, false);
          if (!sent.ok) {
            problem = sent.problem;
            break;
          }
          const own = tool;
          if (own) {
            const settled = await guard.inTurn(() => settlePrompt(host, terminal, own, typed));
            if (!settled.ok) {
              problem = settled.problem;
              break;
            }
          }
          taken += 1;
          if (own === 'agy') {
            await guard.inTurn(() => force(host, agentId, own));
            await untilRead(host, terminal);
          }
        }
        const own = tool;
        // All of them first, because each time it leaves what it is at.
        if (own === 'claude' && taken > 0) await guard.inTurn(() => force(host, agentId, own));
        return { taken, problem };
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

    async attach(host, agentId, folder, file) {
      const found = await find(host, agentId);
      return found.ok ? writeAttachment(machines, host.machine, folder, file) : found;
    },
    readAttachment: (machine, folder, wanted) => readAttachment(machines, machine, folder, wanted),
    removeAttachments: (machine, folder) => removeAttachments(machines, machine, folder),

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
        const { question, address, onScreen } = found.value;
        const chosen = question?.options.find((option) => option.key === key);
        const action = onScreen?.dialog?.actions.find((each) => each.key === key);
        const label = chosen?.label ?? action?.label;
        if (question?.id !== questionId || !onScreen || label === undefined) {
          return failed({ kind: 'other_question' });
        }
        guard.close();
        const option = optionAt(key);
        const pressed =
          option === undefined
            ? await pressKeys(host, address, action?.presses ?? [key])
            : await choose(host, agentId, address, onScreen, option);
        if (!pressed.ok) {
          if (onScreen.dialog) guard.reopen();
          return pressed;
        }
        // The next question can look the same, so it is known only by the change to it.
        await settleAnswer(host, agentId);
        if (onScreen.dialog && guard.isMovingOn()) guard.reopen();
        return ready(label);
      });
    },

    async settings(host, agentId, setup) {
      const found = await find(host, agentId);
      if (!found.ok) return found;
      const screen = await screenOf(host, found.value);
      if (!screen.ok) return screen;
      const shown = readShownSettings(setup.tool, screen.value);
      const kept = await readKeptSettings(machines, host.machine, setup);
      const own = permitted.get(guardOf(host, agentId));
      const isNewer = own !== undefined && own.turn === found.value.turn;
      return ready({
        permissions: shown.permissions ?? (isNewer ? own.permissions : kept.permissions),
        model: shown.model ?? kept.model,
      });
    },

    permit(host, agentId, permissions) {
      const guard = guardOf(host, agentId);
      return guard.promptInTurn(() =>
        guard.inTurn(async () => {
          await guard.untilQuiet();
          const place = await readyForPrompt(host, agentId);
          if (!place.ok) return place;
          const { terminal, activity, tool } = place.value;
          if (activity === 'working') return failed({ kind: 'working' });
          if (!tool || (tool === 'codex' && permissions === 'plan')) {
            return failed({ kind: 'not_changed' });
          }
          const changed =
            tool === 'codex' && permissions !== 'plan'
              ? await chooseCodexMode(host, agentId, terminal, permissions)
              : await cycleModes(host, terminal, tool, permissions);
          if (changed.ok) permitted.set(guard, { permissions, turn: terminal.turn });
          return changed;
        }),
      );
    },

    async commands(machine, setup) {
      const found = await readCommands(machines, machine, setup);
      return found ? ready(found) : failed({ kind: 'machine', problem: 'failed' });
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
      const { address } = found.value;
      const terminal =
        host.session === null
          ? await watchTerminal(opened.value, address, onScreen)
          : await openTerminal(opened.value, address, size, onScreen);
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

    async terminals(host) {
      const listed = await list(host);
      if (!listed.ok) return listed;
      const read = await ask(host, 'doc.get', { name: arrangementName });
      if (!read.ok && read.problem.kind !== 'not_running') return read;
      const { value, version } = read.ok
        ? keptSchema.parse(read.value)
        : { value: null, version: 0 };
      const arrangement = arrangementSchema.safeParse(value);
      return ready({
        terminals: listed.value
          .toSorted((a, b) => a.created_ms - b.created_ms)
          .flatMap((terminal) => {
            const id = idOf(host, terminal);
            if (!id) return [];
            const isShell = terminal.labels[ownLabels.shell] !== undefined;
            return {
              id,
              kind: isShell ? ('shell' as const) : ('agent' as const),
              folder: (isShell && terminal.foreground?.cwd) || terminal.cwd,
              running: isShell ? runningNow(terminal) : null,
            };
          }),
        arrangement: arrangement.success ? arrangement.data : null,
        version,
      });
    },

    async arrange(host, value, version) {
      const kept = await ask(host, 'doc.set', { name: arrangementName, value, version });
      if (kept.ok) return ready(true);
      return 'refusal' in kept && kept.refusal === 'conflict' ? ready(false) : kept;
    },

    async openShell(host, id, folder) {
      const opened = await open(host, true);
      if (!opened.ok) return opened;
      const running = await find(host, id);
      if (running.ok) return ready(undefined);
      if (running.problem.kind !== 'not_running') return running;
      const cwd = folder ?? (await homeOn(host));
      if (cwd === null) return failed({ kind: 'no_folder' });
      const started = await ask(
        host,
        'terminal.run',
        {
          cwd,
          size: firstSize,
          env: { COLORTERM: 'truecolor' },
          labels: { [ownLabels.shell]: id },
          no_parent: true,
          no_notify: true,
          rm: true,
        },
        keysMs,
      );
      if (started.ok) return ready(undefined);
      const isRefused = 'refusal' in started && started.refusal === 'spawn_failed';
      return isRefused ? failed({ kind: 'no_folder' }) : started;
    },

    async runningIn(host, ids) {
      const listed = await list(host);
      if (!listed.ok) return listed;
      const shells = listed.value.flatMap(({ labels, pid }) => {
        const id = labels[ownLabels.shell];
        return id && ids.includes(id) && pid !== null ? [{ id, pid }] : [];
      });
      return runningIn(machines, host.machine, shells);
    },

    async closeShell(host, id) {
      const found = await find(host, id);
      if (!found.ok) return found.problem.kind === 'not_running' ? ready(undefined) : found;
      if (!found.value.labels[ownLabels.shell]) return failed({ kind: 'not_found' });
      return end(host, id);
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
    readShellOutput: (machine, place, shellId) =>
      readShellOutput(machines, machine, place, shellId),
    stopShell: (machine, place, shellId) => stopBackgroundShell(machines, machine, place, shellId),
    readSubagent: (machine, place, subagentId) =>
      readSubagentConversation(machines, machine, place, subagentId),
  };
}

/** Ends well only when nothing lets this Claude work without asking. */
const limitedScript = `
pid=$1 at=$2
words=$(ps -ww -o args= -p "$pid") && [ -n "$words" ] || exit 1
case $words in *dangerously-skip-permissions*|*bypassPermissions*) exit 1 ;; esac
set -- "$HOME"/.claude*/settings*.json /etc/claude-code/*.json "/Library/Application Support/ClaudeCode"/*.json
while [ -n "$at" ] && [ "$at" != / ]; do
  set -- "$@" "$at"/.claude/settings*.json
  at=$(dirname "$at")
done
! grep -qs '"bypassPermissions"' "$@"
`;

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
  session === null ? address : (labels[ownLabels.agent] ?? labels[ownLabels.shell]);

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

function ready<Value>(value: Value): { ok: true; value: Value } {
  return { ok: true, value };
}

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
