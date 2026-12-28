import { expect, test } from 'bun:test';
import type { AgentLaunch, RunningCommand } from '@eng/core';
import { claudeArguments } from './runtime';
import { driveTerminal } from './terminal';

const launch: AgentLaunch = {
  agentId: 'agent-1',
  conversation: '11111111-1111-4111-8111-111111111111',
  prompt: 'Fix the refund retry',
  permissions: 'auto',
  folder: '/home/sam/web',
  library: '.local/share/eng-system/work/library',
  claudeFolder: '.local/share/eng-system/work/claude',
};

const library = '/home/sam/.local/share/eng-system/work/library';
const mcpConfig = '/home/sam/.local/share/eng-system/work/empty-mcp.json';

test('fresh start passes strict MCP isolation, workspace library access, and session ID', () => {
  expect(claudeArguments(launch, library, mcpConfig, false)).toEqual([
    '--permission-mode',
    'auto',
    '--settings',
    '{"permissions":{"disableBypassPermissionsMode":"disable"}}',
    '--strict-mcp-config',
    '--mcp-config',
    mcpConfig,
    '--plugin-dir',
    library,
    '--add-dir',
    library,
    '--append-system-prompt-file',
    `${library}/rules.md`,
    '--session-id',
    launch.conversation,
    '--',
    'Fix the refund retry',
  ]);
});

test('resume keeps strict MCP isolation and workspace library access without resending prompt', () => {
  expect(claudeArguments(launch, library, mcpConfig, true)).toEqual([
    '--permission-mode',
    'auto',
    '--settings',
    '{"permissions":{"disableBypassPermissionsMode":"disable"}}',
    '--strict-mcp-config',
    '--mcp-config',
    mcpConfig,
    '--plugin-dir',
    library,
    '--add-dir',
    library,
    '--append-system-prompt-file',
    `${library}/rules.md`,
    '--resume',
    launch.conversation,
  ]);
});

test('driveTerminal routes cursor keys through sendKey while keeping other keys on terminal.input', async () => {
  const written: unknown[] = [];
  const logicalKeys: string[] = [];
  let finishOutput: (() => void) | undefined;
  const output = new ReadableStream<Uint8Array>({
    start(controller) {
      const frame = JSON.stringify({
        type: 'terminal.frame',
        full: true,
        width: 80,
        height: 24,
        bytes: Buffer.from('ready').toString('base64'),
      });
      controller.enqueue(new TextEncoder().encode(`${frame}\n`));
      finishOutput = () => controller.close();
    },
  });
  const running: RunningCommand = {
    output,
    write: async (input) => {
      const text = typeof input === 'string' ? input : new TextDecoder().decode(input);
      written.push(JSON.parse(text));
    },
    endInput: () => {},
    ended: Promise.resolve({ ok: true, value: { exitCode: 0, errors: '' } }),
    stop: () => {
      const finish = finishOutput;
      finishOutput = undefined;
      finish?.();
    },
  };

  const { terminal, isAttached } = driveTerminal(
    running,
    () => {},
    async (key) => {
      logicalKeys.push(key);
    },
  );
  expect(await isAttached).toBe(true);

  terminal.press('a');
  terminal.press('\u001b[A');
  terminal.press('\u001b[B');
  terminal.press('\u001b[C');
  terminal.press('\u001b[D');
  terminal.press('\r');
  terminal.press('\u001b');
  terminal.press('\t');
  terminal.press('\u0003');
  await Bun.sleep(20);
  terminal.close();
  await terminal.closed;

  expect(logicalKeys).toEqual(['up', 'down', 'right', 'left']);
  expect(written).toEqual([
    { type: 'terminal.input', bytes: Buffer.from('a').toString('base64') },
    { type: 'terminal.input', bytes: Buffer.from('\r').toString('base64') },
    { type: 'terminal.input', bytes: Buffer.from('\u001b').toString('base64') },
    { type: 'terminal.input', bytes: Buffer.from('\t').toString('base64') },
    { type: 'terminal.input', bytes: Buffer.from('\u0003').toString('base64') },
  ]);
});
