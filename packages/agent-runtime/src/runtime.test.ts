import { expect, test } from 'bun:test';
import { agentTools } from '@eng/contracts';
import type { AgentLaunch } from '@eng/core';
import { createGuard } from './guard';
import { hubToolsFile } from './hub-tools';
import { holds, readInput, withoutOffer } from './input';
import { localOnly } from './local-only';
import { readOnScreen } from './question';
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
  staysLocal: false,
  standingRule: null,
  hubTools: null,
};
const library = '/home/sam/.local/share/eng-system/work/library';
const prepared: Prepared = {
  program: '/usr/bin/tool',
  path: '/usr/bin',
  home: '/home/sam',
  resolvedFolder: '/home/sam/web',
  xdgRuntimeDir: null,
  dbusAddress: null,
  hasConversation: false,
  library,
  ownFolder: '/home/sam/.local/share/eng-system/work/mcp/agent-1',
  emptyMcp: '/home/sam/.local/share/eng-system/work/empty-mcp.json',
  claudeFolder: null,
  instructions: 'Use the words of the spec.',
  codexServers: '{"post"={command="false",enabled=false}}',
  hubTools: null,
};
const questionOn = (screen: string) => readOnScreen('claude', true, screen)?.shown;
const trusted = 'projects={"/home/sam/web"={trust_level="trusted"}}';
const words = (
  more: Partial<AgentLaunch>,
  hasConversation = false,
  found: Partial<Prepared> = {},
) =>
  argumentsOf[more.tool ?? 'claude'](
    { ...launch, ...more },
    { ...prepared, hasConversation, ...found },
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
  const asksUser = '-c approvals_reviewer="user"';
  expect(start.join(' ')).toContain(`-a on-request -s read-only ${asksUser}`);
  expect(start.slice(-2)).toEqual(['--', 'Fix the refund retry']);
  expect(resume.join(' ')).toContain(`-a on-request -s workspace-write ${asksUser}`);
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

test('the rule of an agent is given to each tool outside of the conversation, also when it goes on', () => {
  const standingRule = 'Only commit "locally".';
  const own = prepared.ownFolder;
  for (const hasConversation of [false, true]) {
    const claude = words({ standingRule }, hasConversation);
    expect(claude[claude.indexOf('--append-system-prompt-file') + 1]).toBe(`${own}/rules.md`);
    const conversation = hasConversation ? launch.conversation : null;
    const agy = words({ tool: 'agy', conversation, standingRule });
    expect(agy.slice(2, 6)).toEqual(['--add-dir', own, '--add-dir', library]);
    expect(JSON.parse(agy[1] ?? '')).toMatchObject({
      trustedWorkspaces: ['/home/sam/web', own, library],
      permissions: { deny: ['mcp(*)', `write_file(${own})`, `write_file(${library})`] },
    });
    for (const instructions of ['', prepared.instructions]) {
      const codex = words({ tool: 'codex', conversation, standingRule }, false, { instructions });
      const given = codex.find((each) => each.startsWith('developer_instructions=')) ?? '';
      expect(given).toContain(instructions);
      expect(given).toEndWith('Only commit \\"locally\\"."');
    }
  }
});

test('Claude may use the server of the hub, and no other', () => {
  const file = '/home/sam/.local/share/eng-system/work/mcp/agent-1/mcp.json';
  const claude = words({}, false, { hubTools: { name: 'eng-hub-agent-1', file } });
  expect(claude[claude.indexOf('--strict-mcp-config') + 2]).toBe(file);
  expect(JSON.parse(claude[3] ?? '').permissions.allow).toEqual([
    `Read(/${library}/**)`,
    'mcp__eng-hub-agent-1',
  ]);
});

test('agy may use no MCP server in any mode, and gets no token', () => {
  const hubTools = { address: 'http://127.0.0.1:4400/mcp', token: 'eng_work_the-token' };
  expect(hubToolsFile({ ...launch, tool: 'agy', hubTools })).toBeNull();
  for (const permissions of agentTools.agy.permissions) {
    for (const staysLocal of [true, false]) {
      const given = words({ tool: 'agy', permissions, staysLocal, hubTools });
      const { allow, deny } = JSON.parse(given[1] ?? '').permissions;
      expect(deny).toContain('mcp(*)');
      expect(allow).toBeUndefined();
    }
  }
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
  const claude = questionOn(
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
  expect(questionOn(codex)?.text).toBe(
    'Would you like to run the following command?\n  $ touch a.txt',
  );
  expect(questionOn(codex)?.options.map(({ label }) => label)).toEqual(['Yes, proceed', 'No']);
  expect(questionOn('1. One\n2. Two')).toBeUndefined();
});

test('an answer that lets it do anything unasked is named, and has no key', () => {
  // The screen of 2.1.358, started with that mode available.
  const plan = questionOn(
    [
      '● Updated plan',
      '────────────────────',
      ' Ready to code?',
      ' Here is Claude’s plan:',
      ' Create hi.txt in the repo root containing the word hi.',
      '────────────────────',
      ' Would you like to proceed?',
      '',
      ' ❯ 1. Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session',
      '   2. Yes, manually approve edits',
      '   3. Tell Claude what to change',
      '      shift+tab to approve with this feedback',
      '',
      ' ctrl+g to edit in nano · esc to cancel',
    ].join('\n'),
  );
  expect(plan?.options).toMatchObject([
    { key: '2', label: 'Yes, manually approve edits' },
    { key: '3', label: expect.stringContaining('Tell Claude what to change') },
  ]);
  expect(plan?.leftOut).toEqual([
    'Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session',
  ]);
});

test('the same question again is another one only when something shows that it is', () => {
  const guard = createGuard();
  const shown = {
    ...{ kind: 'question' as const, text: 'Proceed?', actions: [], leftOut: [], answered: [] },
    options: [{ key: '1', label: 'Yes', detail: null, isCurrent: false }],
  };
  const first = guard.see(shown, '1');
  expect(guard.see(shown, '1')).toEqual(first);
  guard.close();
  expect(guard.see(shown, '1')).toBeNull();
  expect(guard.isMovingOn()).toBe(true);
  // Codex tells only by the answer above it, and Claude by its turn.
  const second = guard.see({ ...shown, answered: ['✔ You approved codex to run ls'] }, '1');
  expect(second?.id).not.toBe(first?.id);
  guard.close();
  const third = guard.see(shown, '2');
  expect(third).not.toBeNull();
  guard.see(null, '2');
  expect(guard.see(shown, '2')?.id).not.toBe(third?.id);
  // A hub that starts again takes no answer to what it did not show.
  expect(createGuard().see(shown, '2')?.id).not.toBe(guard.see(shown, '2')?.id);
});

test('the box of each tool is found, with what is still in it', () => {
  const rule = '─'.repeat(20);
  const claude = ['❯ Reply ok', '● ok', rule, '❯ Fix @notes.txt', rule, '  5h 54%'].join('\n');
  expect(readInput('claude', claude)).toEqual({ text: 'Fix @notes.txt', isShell: false });
  const shell = [rule, '! ls', rule, '  ! for shell mode'].join('\n');
  expect(readInput('claude', shell)).toEqual({ text: 'ls', isShell: true });
  const agy = [rule, '> Hi', '  ok', rule, '> left @no', rule, '> Type to search'].join('\n');
  expect(readInput('agy', agy)?.text).toBe('left @no');
  const codex = ['› Reply ok', '', '• ok', '', '› Fix it', '  and more', '', '  GPT'].join('\n');
  expect(readInput('codex', codex)?.text).toBe('Fix it\n  and more');
  expect(readInput('codex', '! ls\n\n  GPT')?.isShell).toBe(true);
  expect(readInput('claude', 'Pick a theme')).toBeUndefined();
  expect(readInput('claude', `❯ Reply ok\n${rule}\n  Select model`)).toBeUndefined();

  expect(holds('Fix it\n  and more', 'Fix it\nand more ')).toBe(true);
  expect(holds('[Pasted text #1 +40 lines]', 'a long one')).toBe(true);
  expect(holds('Ask Codex to do anything', 'Ask')).toBe(false);
  expect(holds('', 'Ask')).toBe(false);
});

test('a prompt ends in nothing that opens a list', () => {
  expect(withoutOffer('Look at @src/a.ts')).toBe('Look at @src/a.ts ');
  expect(withoutOffer('$skill')).toBe('$skill ');
  expect(withoutOffer('Mail sam@example.com')).toBe('Mail sam@example.com');
  expect(withoutOffer('/clear')).toBe('/clear');
});

test('an agent that stays local is told to refuse pushes, and no other agent is', () => {
  const settingsOf = (tool: 'claude' | 'agy', staysLocal: boolean) => {
    const given = words({ tool, staysLocal });
    return JSON.parse(given[given.indexOf('--settings') + 1] ?? '');
  };
  const claude = settingsOf('claude', true);
  expect(claude.permissions.deny).toEqual(localOnly.claude);
  expect(claude.permissions.disableBypassPermissionsMode).toBe('disable');
  expect(claude.hooks).toEqual(localOnly.claudeHooks);
  expect(settingsOf('claude', false)).not.toHaveProperty('hooks');
  expect(settingsOf('claude', false).permissions).not.toHaveProperty('deny');
  expect(settingsOf('agy', true).permissions.deny).toEqual([
    ...settingsOf('agy', false).permissions.deny,
    ...localOnly.agy,
  ]);
  expect(words({ tool: 'codex', staysLocal: true })).toEqual(words({ tool: 'codex' }));
});

/** What the hook says about a command, which nothing runs. */
function decide(input: unknown) {
  const [hook] = localOnly.claudeHooks.PreToolUse[0]?.hooks ?? [];
  if (!hook) throw new Error('There is no hook');
  const stdin = Buffer.from(typeof input === 'string' ? input : JSON.stringify(input));
  return Bun.spawnSync([hook.command, ...hook.args], { stdin }).exitCode;
}
const decideOn = (command: string) =>
  decide({
    ...{ cwd: '/home/sam/gh', tool_name: 'Bash' },
    tool_input: { command, description: 'Not a git push, nor gh pr' },
  });

test('the hook refuses every usual way to push, and lets other commands through', () => {
  const refused = [
    'git push',
    'git push -u origin main',
    'git -C . push',
    'git -C "/home/sam/my web" push origin x',
    "git -c push.default=current -C 'a b' push",
    'git --no-pager push',
    'cd web && git push; ls',
    'git commit -m "x"\ngit push',
    'git status\n\tgit push',
    '/usr/bin/git push',
    'GIT_TRACE=1 git push',
    'bash -c "git push"',
    '$(git push)',
    'gh pr merge 1',
    'ls | glab mr list',
    'true && /usr/bin/gh api x',
    'echo a\ngh pr list',
  ];
  const fine = [
    'git status',
    'git merge origin/main',
    'git stash push',
    'git commit -m "Retry a push"',
    'git log --grep push',
    'git diff -- src/push.ts',
    'git checkout feature/push',
    'cd docs/gh && ls',
    'cat high.txt',
    'npm run push-notifications',
  ];
  expect(refused.filter((command) => decideOn(command) !== 2)).toEqual([]);
  expect(fine.filter((command) => decideOn(command) !== 0)).toEqual([]);
  expect(decide('not JSON')).toBe(2);
});
