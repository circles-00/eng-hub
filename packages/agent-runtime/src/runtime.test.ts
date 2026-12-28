import { expect, test } from 'bun:test';
import type { AgentLaunch } from '@eng/core';
import { readQuestion } from './question';
import { argumentsOf, type Prepared } from './tools';

const launch: AgentLaunch = {
  agentId: 'agent-1',
  tool: 'claude',
  conversation: '11111111-1111-4111-8111-111111111111',
  prompt: 'Fix the refund retry',
  permissions: 'auto',
  model: null,
  folder: '/home/sam/web',
  workspaceFolder: '.local/share/eng-system/work',
  library: '.local/share/eng-system/work/library',
  claudeFolder: null,
};
const library = '/home/sam/.local/share/eng-system/work/library';
const prepared: Prepared = {
  program: '/usr/bin/tool',
  path: '/usr/bin',
  home: '/home/sam',
  hasConversation: false,
  library,
  emptyMcp: '/home/sam/.local/share/eng-system/work/empty-mcp.json',
  claudeFolder: null,
  instructions: 'Use the words of the spec.',
  codexServers: '{"post"={command="false",enabled=false}}',
};
const trusted = 'projects={"/home/sam/web"={trust_level="trusted"}}';
const words = (more: Partial<AgentLaunch>, hasConversation = false) =>
  argumentsOf[more.tool ?? 'claude'](
    { ...launch, ...more },
    { ...prepared, hasConversation },
    trusted,
  );

test('claude gets its mode, no MCP servers and the library, also when it goes on', () => {
  const given = [
    '--permission-mode',
    'auto',
    '--settings',
    `{"permissions":{"disableBypassPermissionsMode":"disable","allow":["Read(/${library}/**)"]}}`,
    '--strict-mcp-config',
    '--mcp-config',
    prepared.emptyMcp,
    '--plugin-dir',
    library,
    '--append-system-prompt-file',
    `${library}/rules.md`,
  ];
  const id = launch.conversation ?? '';
  expect(words({})).toEqual([...given, '--session-id', id, '--', 'Fix the refund retry']);
  expect(words({}, true)).toEqual([...given, '--resume', id]);
  expect(words({ model: 'haiku' }).slice(0, 4)).toEqual([
    '--permission-mode',
    'auto',
    '--model',
    'haiku',
  ]);
});

test('codex gets a sandbox, no servers or apps and the library, also when it goes on', () => {
  const start = words({ tool: 'codex', conversation: null, permissions: 'manual' });
  const resume = words({ tool: 'codex', permissions: 'acceptEdits' });
  for (const each of [start, resume]) {
    expect(each).toContain('check_for_update_on_startup=false');
    expect(each).toContain(`mcp_servers=${prepared.codexServers}`);
    expect(each.join(' ')).toContain('--disable apps --disable plugins');
    expect(each.join(' ')).toContain('Use the words of the spec.');
  }
  expect(start.join(' ')).toContain('-a on-request -s read-only');
  expect(start.slice(-2)).toEqual(['--', 'Fix the refund retry']);
  expect(resume.join(' ')).toContain('-a on-request -s workspace-write');
  expect(resume[0]).toBe('resume');
  expect(resume.at(-1)).toBe(launch.conversation ?? '');
  expect(words({ tool: 'codex' }).join(' ')).toContain('-a never -s workspace-write');
});

test('agy gets its mode, may use no MCP server and gets the library', () => {
  const [, settings = '', ...rest] = words({ tool: 'agy', conversation: null });
  expect(JSON.parse(settings)).toEqual({
    trustedWorkspaces: ['/home/sam/web', library],
    agentMode: 'auto',
    permissions: { deny: ['mcp(*)', `write_file(${library})`] },
  });
  expect(rest).toEqual(['--add-dir', library, '--prompt-interactive', 'Fix the refund retry']);
  expect(words({ tool: 'agy' }).slice(-2)).toEqual(['--conversation', launch.conversation ?? '']);
});

test('no tool can be started in a mode that never asks and has no limits', () => {
  for (const tool of ['claude', 'codex', 'agy'] as const) {
    for (const permissions of ['plan', 'manual', 'acceptEdits', 'auto'] as const) {
      expect(words({ tool, permissions }).join(' ')).not.toMatch(
        /dangerously|yolo|danger-full-access|bypassPermissions\b|always-proceed/,
      );
    }
  }
});

test('a question is read from the screen of each tool, with only its own words', () => {
  const claude = readQuestion(
    [
      '● 1. An older list',
      '────────────────────',
      ' Bash command',
      '',
      '   bun test',
      '',
      ' Do you want to proceed?',
      ' ❯ 1. Yes',
      '   2. Yes, and don’t ask again for',
      '      bun test in this folder',
      '   3. No',
      '',
      ' Esc to cancel',
    ].join('\n'),
    1,
  );
  expect(claude?.text).toBe('Bash command\n\n   bun test\n\n Do you want to proceed?');
  expect(claude?.options.map(({ label }) => label)).toEqual([
    'Yes',
    'Yes, and don’t ask again for bun test in this folder',
    'No',
  ]);
  const codex = [
    '• I will make the file.',
    '',
    '  Would you like to run the following command?',
    '  $ touch a.txt',
    '',
    '› 1. Yes, proceed (y)',
    '  2. No (esc)',
  ].join('\n');
  expect(readQuestion(codex, 1)?.text).toBe(
    'Would you like to run the following command?\n  $ touch a.txt',
  );
  expect(readQuestion(codex, 1)?.options.map(({ label }) => label)).toEqual(['Yes, proceed', 'No']);
  expect(readQuestion(codex, 1)?.id).not.toBe(readQuestion(codex, 2)?.id);
  expect(readQuestion('1. One\n2. Two', 1)).toBeNull();
});
