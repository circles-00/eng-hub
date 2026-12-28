import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type {
  AgentHost,
  AgentLaunch,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  SeenAgent,
} from '@eng/core';

export interface AgentRuntimeUnderTest {
  runtime: AgentRuntime;
  host: AgentHost;
  /** Another workspace on the same machine. */
  otherHost: AgentHost;
  /** A folder that exists on the machine. */
  folder: string;
  /** Makes an agent that waits finish something. */
  work(agentId: string): Promise<unknown>;
  /** Makes an agent that waits ask for permission. */
  ask(agentId: string): Promise<unknown>;
  sleep(): Promise<unknown>;
  wake(): Promise<unknown>;
  stop(): Promise<unknown>;
}

export function testAgentRuntime(create: () => Promise<AgentRuntimeUnderTest>, waitMs = 20_000) {
  describe('AgentRuntime', () => {
    let under: AgentRuntimeUnderTest;
    const sightings: AgentSighting[] = [];
    let watching: { stop(): void };

    beforeAll(async () => {
      under = await create();
    });
    afterAll(async () => {
      watching?.stop();
      await under.stop();
    });

    const launch = (agentId: string): AgentLaunch => ({
      agentId,
      conversation: crypto.randomUUID(),
      prompt: 'Say hello',
      permissions: 'manual',
      folder: under.folder,
      library: `${under.host.folder}/library`,
      claudeFolder: null,
    });
    const seen = (agentId: string): SeenAgent | undefined => {
      const last = sightings.at(-1);
      return last?.ok ? last.agents.get(agentId) : undefined;
    };
    async function until(isTrue: () => unknown) {
      const giveUpAt = performance.now() + waitMs;
      while (!isTrue()) {
        if (performance.now() > giveUpAt) {
          throw new Error(`It did not happen. Last seen: ${Bun.inspect(sightings.at(-1))}`);
        }
        await Bun.sleep(20);
      }
    }

    test('an agent starts with its prompt, and is seen by who watches', async () => {
      const { runtime, host } = under;
      watching = runtime.watch(host, (sighting) => sightings.push(sighting));
      const wanted = launch('one');
      unwrap(await runtime.start(host, wanted));
      unwrap(await runtime.start(host, wanted));
      await until(() => seen('one'));
      expect(sightings.at(-1)).toMatchObject({ ok: true });
      await under.work('one');
      await until(() => seen('one')?.activity === 'waiting');
    }, 60_000);

    test('a prompt makes it work, and a new turn shows that it did', async () => {
      const before = seen('one')?.turn;
      unwrap(await under.runtime.prompt(under.host, 'one', 'Go on\nwith two lines'));
      await until(() => seen('one')?.turn !== before);
      await under.work('one');
      await until(() => seen('one')?.activity === 'waiting');
    }, 60_000);

    test('a question can be answered once, and a prompt is kept from answering it', async () => {
      const { runtime, host } = under;
      expect(unwrap(await runtime.question(host, 'one'))).toBeNull();
      await under.ask('one');
      await until(() => seen('one')?.activity === 'asking');
      expect(await runtime.prompt(host, 'one', '1')).toEqual(problem('asking'));
      const question = unwrap(await runtime.question(host, 'one'));
      expect(question?.options.map(({ key }) => key)).toEqual(['1', '2']);
      const questionId = question?.id ?? '';
      const wrong = { questionId: 'another', key: '1' };
      expect(await runtime.answer(host, 'one', wrong)).toEqual(problem('other_question'));
      expect(await runtime.answer(host, 'one', { questionId, key: '9' })).toEqual(
        problem('other_question'),
      );
      expect(unwrap(await runtime.answer(host, 'one', { questionId, key: '1' }))).toBe('Yes');
      expect(await runtime.answer(host, 'one', { questionId, key: '1' })).toEqual(
        problem('other_question'),
      );
    }, 60_000);

    test('a terminal starts with a whole screen, and sends one after each new size', async () => {
      const { runtime, host } = under;
      const screens: { full: boolean; columns: number; rows: number }[] = [];
      const terminal = unwrap(
        await runtime.openTerminal(host, 'one', { columns: 90, rows: 30 }, (screen) =>
          screens.push(screen),
        ),
      );
      await until(() => screens.length > 0);
      expect(screens[0]).toMatchObject({ full: true, columns: 90, rows: 30 });
      terminal.resize({ columns: 50, rows: 20 });
      await until(() =>
        screens.some(({ full, columns, rows }) => full && columns === 50 && rows === 20),
      );
      const count = screens.filter(({ full }) => full).length;
      terminal.resize({ columns: 50, rows: 20 });
      await until(() => screens.filter(({ full }) => full).length > count);
      terminal.close();
      await terminal.closed;
    }, 60_000);

    test('opening a terminal again ends the one from before', async () => {
      const { runtime, host } = under;
      const size = { columns: 90, rows: 30 };
      const first = unwrap(await runtime.openTerminal(host, 'one', size, () => {}));
      const second = unwrap(await runtime.openTerminal(host, 'one', size, () => {}));
      await first.closed;
      second.close();
      await second.closed;
    }, 60_000);

    test('another workspace neither sees nor reaches it', async () => {
      const { runtime, otherHost } = under;
      const others: AgentSighting[] = [];
      const other = runtime.watch(otherHost, (sighting) => others.push(sighting));
      await until(() => others.length > 0);
      other.stop();
      expect(others).toEqual([{ ok: true, agents: new Map() }]);
      expect(await runtime.prompt(otherHost, 'one', 'Hello')).toEqual(problem('not_running'));
      expect(await runtime.question(otherHost, 'one')).toEqual(problem('not_running'));
      expect(
        await runtime.openTerminal(otherHost, 'one', { columns: 90, rows: 30 }, () => {}),
      ).toEqual(problem('not_running'));
      unwrap(await runtime.stop(otherHost, 'one'));
      expect(seen('one')).toBeDefined();
    }, 60_000);

    test('it goes on while its machine sleeps, and is seen again after that', async () => {
      const told = sightings.length;
      await under.sleep();
      await until(() => sightings.at(-1)?.ok === false);
      await under.wake();
      await until(() => seen('one'));
      const since = sightings.slice(told);
      expect(since.filter((each) => each.ok && !each.agents.has('one'))).toEqual([]);
    }, 90_000);

    test('nothing from before is told after it was stopped', async () => {
      const { runtime, host } = under;
      unwrap(await runtime.stop(host, 'one'));
      const told = sightings.length;
      await until(() => !seen('one'));
      const later = sightings.slice(told);
      expect(later.some((sighting) => sighting.ok && sighting.agents.has('one'))).toBe(false);
      unwrap(await runtime.stop(host, 'one'));
      expect(await runtime.prompt(host, 'one', 'Hello')).toEqual(problem('not_running'));
    }, 60_000);
  });
}

const problem = (kind: Exclude<AgentProblem['kind'], 'machine'>): AgentResult<never> => ({
  ok: false,
  problem: { kind },
});

function unwrap<Value>(result: AgentResult<Value>): Value {
  if (!result.ok) throw new Error(`It failed: ${Bun.inspect(result.problem)}`);
  return result.value;
}
