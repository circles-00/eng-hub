import type { ConversationItem, SessionDetails } from '@eng/contracts';
import type {
  AgentActivity,
  ConversationPlace,
  ConversationSighting,
  FollowedConversation,
  MachineAccess,
  MachineExecutor,
} from '@eng/core';
import { z } from 'zod';
import { parseJson } from '../connection';
import { readAgyUpdates } from './agy';
import { claudeReader } from './claude';
import { detailsOfTurns, itemsOfTurn, type Turn, turnSchema } from './codex';
import { type Answer, type Ending, openTool, readLines } from './tool-process';

const tryAgainMs = 3_000;
const settleMs = 80;
const turnsAtOnce = 50;
/** How often to look again while the agent works, for tools that don't tell what is new. */
const codexEveryMs = 1_500;
const agyEveryMs = 4_000;

type Machines = Pick<MachineExecutor, 'run' | 'stream'>;
type Tell = (items: readonly ConversationItem[], details?: SessionDetails) => void;

interface Reading {
  /** Never rejects. */
  ended: Promise<Ending>;
  agentIs(activity: AgentActivity | 'ended'): void;
  stop(): void;
}

const readers = { claude: readClaude, codex: readCodex, agy: readAgy };

/** Reads a conversation from beside the agent, and again by itself whenever that breaks off. */
export function followConversation(
  machines: Machines,
  machine: MachineAccess,
  place: ConversationPlace,
  onSighting: (sighting: ConversationSighting) => void,
): FollowedConversation {
  let isStopped = false;
  let activity: AgentActivity | 'ended' = 'waiting';
  let reading: Reading | undefined;
  let told: ConversationSighting | undefined;

  function tell(sighting: ConversationSighting) {
    if (isStopped || Bun.deepEquals(told, sighting)) return;
    told = sighting;
    onSighting(sighting);
  }

  void (async () => {
    while (!isStopped) {
      reading = readers[place.tool](machines, machine, place, (items, details) =>
        tell({ ok: true, items, ...(details ? { details } : {}) }),
      );
      reading.agentIs(activity);
      const ending = await reading.ended;
      if (ending === 'later') tell({ ok: true, items: [] });
      else tell({ ok: false, problem: ending });
      if (!isStopped) await Bun.sleep(tryAgainMs);
    }
  })();

  return {
    agentIs(now) {
      activity = now;
      reading?.agentIs(now);
    },
    stop() {
      isStopped = true;
      reading?.stop();
    },
  };
}

const notYet = 94;

/** First says how many lines there are. Ends with the connection, which only closes its input. */
const tailScript = `
case $1 in /*) config=$1 ;; *) config=$HOME/$1 ;; esac
for file in "$config"/projects/*/"$2.jsonl"; do
  [ -f "$file" ] || continue
  wc -l <"$file"
  tail -n +1 -F "$file" 2>/dev/null &
  cat >/dev/null
  kill $! 2>/dev/null
  exit 0
done
exit ${notYet}
`;

function readClaude(
  { stream }: Machines,
  machine: MachineAccess,
  { id, claudeFolder, folder }: ConversationPlace,
  tell: Tell,
): Reading {
  const reader = claudeReader(folder);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** How many lines of what is there already are still to come. */
  let left: number | undefined;
  const running = stream(machine, {
    program: '/bin/sh',
    args: ['-c', tailScript, 'sh', claudeFolder ?? '.claude', id],
  });
  return {
    ended: running.then(async (started) => {
      if (!started.ok) return { kind: 'machine', problem: started.problem };
      await readLines(started.value, (line) => {
        if (left === undefined) left = Number(line);
        else {
          reader.read(parseJson(line));
          left -= 1;
        }
        // Half of a long one would show how it began, and then run through all of it.
        if (left > 0) return;
        timer ??= setTimeout(() => {
          timer = undefined;
          tell(reader.items(), reader.details());
        }, settleMs);
      });
      const ended = await started.value.ended;
      if (!ended.ok) return { kind: 'machine', problem: ended.problem };
      return ended.value.exitCode === notYet
        ? 'later'
        : { kind: 'machine', problem: 'no_answer' as const };
    }),
    // It tells by itself what is new.
    agentIs: () => {},
    stop() {
      clearTimeout(timer);
      void running.then((started) => started.ok && started.value.stop());
    },
  };
}

const turnsSchema = z.object({ data: z.array(turnSchema), nextCursor: z.string().nullish() });

function readCodex(
  machines: Machines,
  machine: MachineAccess,
  { id, folder }: ConversationPlace,
  tell: Tell,
): Reading {
  const looks = lookAgain(codexEveryMs);
  const turns = new Map<string, Turn>();
  let stop = () => {};

  async function read(): Promise<Ending> {
    const opened = await openTool(machines, machine, folder, ['codex', 'app-server']);
    if (!opened.ok) return { kind: 'machine', problem: opened.problem };
    const tool = opened.value;
    stop = tool.stop;
    const greeted = await tool.ask('initialize', {
      clientInfo: { name: 'eng-system', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    });
    if (!greeted.ok) return tool.whyNot();
    void tool.tell('initialized');

    /** From the newest back to one that is known, or to the first. */
    async function readTurns(): Promise<Ending | undefined> {
      const fresh: Turn[] = [];
      let cursor: string | null = null;
      do {
        const answer: Answer = await tool.ask('thread/turns/list', {
          threadId: id,
          cursor,
          limit: turns.size === 0 ? turnsAtOnce : 3,
          itemsView: 'full',
          sortDirection: 'desc',
        });
        // It says this of a conversation that is open and has nothing in it yet.
        if (!answer.ok && answer.message.startsWith('thread not loaded')) {
          tool.stop();
          return 'later';
        }
        const page = answer.ok ? turnsSchema.safeParse(answer.result).data : undefined;
        if (!page) return tool.whyNot();
        fresh.push(...page.data);
        cursor = page.data.some((turn) => turns.has(turn.id)) ? null : (page.nextCursor ?? null);
      } while (cursor);
      for (const turn of fresh.reverse()) turns.set(turn.id, turn);
      return undefined;
    }

    while (!looks.isOver()) {
      const isBusy = looks.isBusy();
      const ending = await readTurns();
      if (ending) return ending;
      const all = [...turns.values()];
      tell(
        all.flatMap((turn) => itemsOfTurn(turn, folder, isBusy && turn === all.at(-1))),
        detailsOfTurns(all, isBusy),
      );
      await looks.next();
    }
    tool.stop();
    return 'later';
  }

  return {
    ended: read(),
    agentIs: looks.agentIs,
    stop() {
      looks.end();
      stop();
    },
  };
}

function readAgy(
  machines: Machines,
  machine: MachineAccess,
  { id, folder }: ConversationPlace,
  tell: Tell,
): Reading {
  const looks = lookAgain(agyEveryMs);
  let stop = () => {};

  /** It keeps what it read once, so every look takes a new one. */
  async function readOnce(): Promise<Ending | undefined> {
    const updates: unknown[] = [];
    const wasBusy = looks.isBusy();
    const opened = await openTool(machines, machine, folder, ['agy', 'acp'], (update) =>
      updates.push(update),
    );
    if (!opened.ok) return { kind: 'machine', problem: opened.problem };
    const tool = opened.value;
    stop = tool.stop;
    const greeted = await tool.ask('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const loaded =
      greeted.ok &&
      (await tool.ask('session/load', { sessionId: id, cwd: folder, mcpServers: [] })).ok;
    if (!loaded) return tool.whyNot();
    tool.stop();
    // What it does now is told only after the first look began.
    const { items, details } = readAgyUpdates(updates, folder, wasBusy || looks.isBusy());
    tell(items, details);
    return undefined;
  }

  return {
    ended: (async () => {
      while (!looks.isOver()) {
        const ending = await readOnce();
        if (ending) return ending;
        await looks.next();
      }
      return 'later';
    })(),
    agentIs: looks.agentIs,
    stop() {
      looks.end();
      stop();
    },
  };
}

/** When to look again: whenever the agent does something else, and every so often while it works. */
function lookAgain(everyMs: number) {
  let activity: AgentActivity | 'ended' = 'waiting';
  let isOver = false;
  let isNews = false;
  let wake = () => {};
  const isBusy = () => activity === 'working' || activity === 'asking';
  return {
    isBusy,
    isOver: () => isOver,
    agentIs(now: AgentActivity | 'ended') {
      activity = now;
      isNews = true;
      wake();
    },
    end() {
      isOver = true;
      wake();
    },
    async next(): Promise<void> {
      if (!isNews && !isOver) {
        const { promise, resolve } = Promise.withResolvers<void>();
        wake = resolve;
        const timer = isBusy() ? setTimeout(resolve, everyMs) : undefined;
        await promise;
        clearTimeout(timer);
      }
      isNews = false;
    },
  };
}
