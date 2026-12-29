import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentProgram, createAgentRuntime } from '@eng/agent-runtime';
import type { AgentTerminal, MachineExecutor, TerminalScreen } from '@eng/core';

// The hub looks at what the user started by themselves in the runner's usual session. Here that
// session is in a folder of the test, so the one of whoever runs this is never reached.

const program = Bun.which(agentProgram.program) ?? '';
const size = { columns: 60, rows: 20 };
const host = { machine: { id: 'own', device: 'own', login: null }, session: null };

let folder: string;
let env: Record<string, string>;
const said = (...args: string[]) => {
  const { stdout, exitCode } = Bun.spawnSync([program, ...args], { env, cwd: folder });
  return { text: stdout.toString(), exitCode };
};
const terminals = () =>
  JSON.parse(said('ls', '--json').text).terminals.map(({ address }: { address: string }) =>
    JSON.parse(said('get', address, '--json').text),
  );

function executor(): Pick<MachineExecutor, 'run' | 'stream'> {
  return {
    async run(_, { program, args = [] }) {
      const { stdout, exitCode } = Bun.spawnSync([program, ...args], { env });
      return { ok: true, value: { exitCode, output: new Uint8Array(stdout), errors: '' } };
    },
    async stream(_, { program, args = [] }) {
      const running = Bun.spawn([program, ...args], { env, stdin: 'pipe', stderr: 'ignore' });
      const ended = running.exited.then(
        (exitCode) => ({ ok: true, value: { exitCode, errors: '' } }) as const,
      );
      return {
        ok: true,
        value: {
          output: running.stdout,
          async write(input) {
            running.stdin.write(input);
            await running.stdin.flush();
          },
          endInput: () => void running.stdin.end(),
          ended,
          stop: () => running.kill(),
        },
      };
    },
  };
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-o-'));
  await mkdir(join(folder, 'run'), { mode: 0o700 });
  env = {
    HOME: folder,
    XDG_RUNTIME_DIR: join(folder, 'run'),
    PATH: process.env.PATH ?? '',
    SHELL: '/bin/bash',
  };
  said('run', '--no-parent', '--bg', '--', '/bin/bash', '--norc');
});
afterAll(async () => {
  for (const { address } of terminals()) said('kill', address);
  said('server', 'stop');
  await rm(folder, { recursive: true, force: true });
});

test('what was started elsewhere keeps its size and place, also when somebody types there', async () => {
  const [before] = terminals();
  const runtime = createAgentRuntime(executor());
  const screens: TerminalScreen[] = [];
  const opened = await runtime.openTerminal(host, before.address, size, (screen) =>
    screens.push(screen),
  );
  if (!opened.ok) throw new Error(opened.problem.kind);
  const terminal: AgentTerminal = opened.value;
  const until = async (isTrue: () => boolean) => {
    const giveUpAt = performance.now() + 10_000;
    while (!isTrue() && performance.now() < giveUpAt) await Bun.sleep(20);
    expect(isTrue()).toBe(true);
  };
  await until(() => screens.length > 0);
  const own = { columns: before.cols, rows: before.rows };
  expect(own).not.toEqual(size);
  expect(screens[0]).toMatchObject({ full: true, ...own });

  terminal.resize(size);
  await until(() => screens.filter(({ full }) => full).length > 1);
  terminal.press('echo it is $((40 + 2)); stty size\r');
  await until(() => screens.some(({ text }) => text.includes('it is 42')));
  await until(() => screens.some(({ text }) => text.includes(`${own.rows} ${own.columns}`)));
  terminal.close();
  await terminal.closed;
  await Bun.sleep(300);

  const same = ({ address, cols, rows, labels, name, pid }: typeof before) => ({
    ...{ address, cols, rows, labels, name, pid },
  });
  expect(terminals().map(same)).toEqual([same(before)]);
  expect(screens.every(({ columns }) => columns === own.columns)).toBe(true);
}, 30_000);
