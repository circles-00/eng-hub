import { expect, test } from 'bun:test';
import type { AgentHost, MachineExecutor, RunningCommand } from '@eng/core';
import { createAgentRuntime } from './runtime';

type Ask = (method: string) => unknown;

const host: AgentHost = {
  machine: { id: 'm', device: 'laptop', system: 'linux', login: null } as AgentHost['machine'],
  session: 'eng-work',
};

/** The program that keeps agents running, as its lines are. `answer` gives what a method returns. */
function lineTo(answer: Ask): RunningCommand {
  const ended = Promise.withResolvers<Awaited<RunningCommand['ended']>>();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  let isFirst = true;
  return {
    output: readable,
    async write(input) {
      const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
      const isGreeting = isFirst;
      isFirst = false;
      if (!isGreeting && bytes[4] !== 0) return;
      const { id, method } = JSON.parse(
        new TextDecoder().decode(isGreeting ? bytes : bytes.subarray(9)),
      );
      const said = new TextEncoder().encode(JSON.stringify({ id, result: answer(method) }));
      if (isGreeting) {
        void writer.write(Buffer.concat([said, Buffer.from('\n')]));
        return;
      }
      const header = new Uint8Array(9);
      new DataView(header.buffer).setUint32(5, said.length, true);
      void writer.write(Buffer.concat([header, said]));
    },
    endInput() {},
    ended: ended.promise,
    stop() {
      void writer.close().catch(() => {});
      ended.resolve({ ok: true, value: { exitCode: 0 } } as Awaited<RunningCommand['ended']>);
    },
  };
}

const notRunning = (): RunningCommand => ({
  output: new Blob([]).stream(),
  write: async () => {},
  endInput() {},
  ended: Bun.sleep(20).then(
    () => ({ ok: true, value: { exitCode: 93 } }) as Awaited<RunningCommand['ended']>,
  ),
  stop() {},
});

const nothingKept = { value: null, version: 0 };
const shell = (id: string, pid: number | null) => ({
  ...{ address: `@${id}`, labels: { shell: id }, cwd: '/work', state: 'running' },
  ...{ created_ms: 1, pid, foreground: pid === null ? null : { name: 'bash', pid } },
});

test('a shell that is being created is listed, and nothing runs in it yet', async () => {
  const asked: string[] = [];
  const machines = {
    stream: async () => ({
      ok: true as const,
      value: lineTo((method) =>
        method === 'terminal.list'
          ? { terminals: [shell('new', null), shell('old', 7)] }
          : nothingKept,
      ),
    }),
    async run(_machine: unknown, { program }: { program: string }) {
      asked.push(program);
      const output = new TextEncoder().encode('7 1 bash\n8 7 sleep\n');
      return { ok: true as const, value: { exitCode: 0, output } };
    },
  } as unknown as MachineExecutor;
  const runtime = createAgentRuntime(machines);
  const listed = await runtime.terminals(host);
  expect(listed).toMatchObject({
    ok: true,
    value: { terminals: [{ running: null }, { running: null }] },
  });
  const ids = listed.ok ? listed.value.terminals.map(({ id }) => id) : [];
  expect(ids).toEqual(['new', 'old']);
  expect(await runtime.runningIn(host, ids)).toEqual({
    ok: true,
    value: new Map([['old', ['sleep']]]),
  });
  expect(asked).toEqual(['ps']);
});

test('a first shell starts the session, also while a page only looks', async () => {
  const allowed: string[] = [];
  const machines = {
    async stream(_machine: unknown, { args }: { args: string[] }) {
      const mayStart = args.at(-1) ?? '';
      allowed.push(mayStart);
      const value =
        mayStart === 'yes'
          ? lineTo((method) => (method === 'terminal.list' ? { terminals: [] } : nothingKept))
          : notRunning();
      return { ok: true as const, value };
    },
  } as unknown as MachineExecutor;
  const runtime = createAgentRuntime(machines);
  const [looked, opened] = await Promise.all([
    runtime.terminals(host),
    runtime.openShell(host, 'one', '/work'),
  ]);
  expect(looked).toMatchObject({ ok: true, value: { terminals: [] } });
  expect(opened).toEqual({ ok: true, value: undefined });
  expect(allowed).toEqual(['no', 'yes']);
});
