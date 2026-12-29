import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type {
  AgentHost,
  AgentLaunch,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  ConversationSighting,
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
  /** The same, and the same question once more right after its answer. */
  askTwice(agentId: string): Promise<unknown>;
  /** Runs `sleep` in a shell. */
  runInShell(id: string): Promise<unknown>;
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
      tool: 'claude',
      conversation: crypto.randomUUID(),
      prompt: 'Say hello',
      permissions: 'manual',
      model: null,
      folder: under.folder,
      workspaceFolder: 'work',
      library: 'work/library',
      claudeFolder: null,
      staysLocal: false,
      standingRule: null,
      hubTools: null,
    });
    const seen = (agentId: string): SeenAgent | undefined => {
      const last = sightings.at(-1);
      return last?.ok ? last.agents.get(agentId) : undefined;
    };
    async function until(isTrue: () => unknown) {
      const giveUpAt = performance.now() + waitMs;
      while (!(await isTrue())) {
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

    test('answers that cross each other answer one question, also when the next looks the same', async () => {
      const { runtime, host } = under;
      await under.work('one');
      await until(() => seen('one')?.activity === 'waiting');
      await under.askTwice('one');
      await until(() => seen('one')?.activity === 'asking');
      const first = unwrap(await runtime.question(host, 'one'));
      const answer = { questionId: first?.id ?? '', key: '1' };
      const answers = await Promise.all([1, 2, 3].map(() => runtime.answer(host, 'one', answer)));
      expect(answers.map(({ ok }) => ok)).toEqual([true, false, false]);
      expect(answers[1]).toEqual(problem('other_question'));
      const second = unwrap(await runtime.question(host, 'one'));
      expect(second?.text).toBe(first?.text ?? '');
      expect(second?.id).not.toBe(first?.id);
      unwrap(await runtime.answer(host, 'one', { questionId: second?.id ?? '', key: '1' }));
      expect(unwrap(await runtime.question(host, 'one'))).toBeNull();
      await under.work('one');
      await until(() => seen('one')?.activity === 'waiting');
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

    test('two terminals of one agent stay open, and closing one leaves the other', async () => {
      const { runtime, host } = under;
      const size = { columns: 90, rows: 30 };
      const first = unwrap(await runtime.openTerminal(host, 'one', size, () => {}));
      const texts: string[] = [];
      const second = unwrap(
        await runtime.openTerminal(host, 'one', size, ({ text }) => texts.push(text)),
      );
      first.close();
      await first.closed;
      const count = texts.length;
      second.press('x');
      await until(() => texts.length > count);
      second.press('\u007f');
      second.close();
      await second.closed;
    }, 60_000);

    test('a shell opens in a folder, runs something, and is closed with it', async () => {
      const { runtime, host, otherHost, folder } = under;
      const id = crypto.randomUUID();
      unwrap(await runtime.openShell(host, id, folder));
      unwrap(await runtime.openShell(host, id, folder));
      const shells = async (on = host) =>
        unwrap(await runtime.terminals(on)).terminals.filter(({ kind }) => kind === 'shell');
      expect(await shells()).toMatchObject([{ id, kind: 'shell', folder }]);
      expect(await shells(otherHost)).toEqual([]);
      const all = unwrap(await runtime.terminals(host)).terminals;
      expect(all[0]).toEqual({ id: 'one', kind: 'agent', folder, running: null });
      const running = async () => unwrap(await runtime.runningIn(host, [id, 'one'])).get(id);
      await until(async () => (await running()) === undefined);
      await under.runInShell(id);
      await until(async () => (await shells())[0]?.running === 'sleep');
      expect(await running()).toEqual(['sleep']);
      // An agent is not closed as a shell, and a shell is not seen as an agent.
      expect(await runtime.closeShell(host, 'one')).toEqual(problem('not_found'));
      expect(seen(id)).toBeUndefined();
      const terminal = unwrap(
        await runtime.openTerminal(host, id, { columns: 90, rows: 30 }, () => {}),
      );
      unwrap(await runtime.closeShell(otherHost, id));
      expect(await shells()).toHaveLength(1);
      unwrap(await runtime.closeShell(host, id));
      await terminal.closed;
      expect(await shells()).toEqual([]);
      unwrap(await runtime.closeShell(host, id));
    }, 60_000);

    test('an arrangement is kept there, and never over one that came after it was read', async () => {
      const { runtime, host, otherHost } = under;
      const now = async (on = host) => {
        const { arrangement, version } = unwrap(await runtime.terminals(on));
        return { arrangement, version };
      };
      expect(await now()).toEqual({ arrangement: null, version: 0 });
      const spaceWith = (name: string) => ({
        spaces: [
          { id: 's', name, tabs: [{ id: 't', name: null, columns: [['one']], zoomed: null }] },
        ],
      });
      expect(unwrap(await runtime.arrange(host, spaceWith('first'), 0))).toBe(true);
      expect(unwrap(await runtime.arrange(host, spaceWith('late'), 0))).toBe(false);
      const { arrangement, version } = await now();
      expect(arrangement).toEqual(spaceWith('first'));
      expect(unwrap(await runtime.arrange(host, spaceWith('second'), version))).toBe(true);
      expect((await now()).arrangement).toEqual(spaceWith('second'));
      expect((await now(otherHost)).arrangement).toBeNull();
    }, 60_000);

    test('its conversation is told, and again when something is added', async () => {
      const { runtime, host, folder } = under;
      await until(() => seen('one')?.conversation);
      const { id = '', claudeFolder = null } = seen('one')?.conversation ?? {};
      const told: ConversationSighting[] = [];
      const place = { tool: 'claude' as const, id, claudeFolder, folder };
      const followed = runtime.follow(host.machine, place, (sighting) => told.push(sighting));
      const prompts = () => {
        const last = told.at(-1);
        return last?.ok
          ? last.items.flatMap((item) => (item.kind === 'prompt' ? item.text : []))
          : [];
      };
      await until(() => prompts().includes('Say hello'));
      const before = seen('one')?.turn;
      unwrap(await runtime.prompt(host, 'one', 'Tell me more'));
      followed.agentIs('working');
      await until(() => prompts().at(-1) === 'Tell me more');
      expect(prompts()).toEqual(['Say hello', 'Go on\nwith two lines', ...prompts().slice(2)]);
      followed.stop();
      await until(() => seen('one')?.turn !== before);
      await under.work('one');
      await until(() => seen('one')?.activity === 'waiting');
    }, 60_000);

    test('a file is put where the agent can read it', async () => {
      const file = { name: '../two words.txt', content: new TextEncoder().encode('hello') };
      const { runtime, host, otherHost } = under;
      const folder = `.local/share/eng-system/work/attachments/one-${crypto.randomUUID()}`;
      const path = unwrap(await runtime.attach(host, 'one', folder, file));
      expect(path).toStartWith('/');
      expect(await runtime.attach(otherHost, 'one', folder, file)).toEqual(problem('not_running'));
      const again = unwrap(await runtime.attach(host, 'one', folder, file));
      expect(again).not.toBe(path);
      const read = (name: string, largest = 5) =>
        runtime.readAttachment(host.machine, folder, { name, largest });
      for (const each of [path, again]) {
        expect(await read(each.split('/').at(-1) ?? '')).toEqual({ ok: true, value: file.content });
      }
      const name = path.split('/').at(-1) ?? '';
      expect(await read(name, 4)).toEqual(problem('not_found'));
      for (const wrong of ['', '.', '..', 'none.txt', `../${folder.split('/').at(-1)}/${name}`]) {
        expect(await read(wrong)).toEqual(problem('not_found'));
      }
      unwrap(await runtime.removeAttachments(host.machine, folder));
      expect(await read(name)).toEqual(problem('not_found'));
      unwrap(await runtime.removeAttachments(host.machine, folder));
    }, 60_000);

    test('what it does can be ended without ending it', async () => {
      const { runtime, host } = under;
      unwrap(await runtime.prompt(host, 'one', 'Be slow'));
      await until(() => seen('one')?.activity === 'working');
      unwrap(await runtime.interrupt(host, 'one'));
      await until(() => seen('one')?.activity === 'waiting');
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

const problem = (
  kind: 'not_running' | 'asking' | 'unclear' | 'other_question' | 'not_found',
): AgentResult<never> => ({
  ok: false,
  problem: { kind },
});

function unwrap<Value>(result: AgentResult<Value>): Value {
  if (!result.ok) throw new Error(`It failed: ${Bun.inspect(result.problem)}`);
  return result.value;
}
