import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmod,
  exists,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReviewTool } from '@eng/contracts';
import type { MachineAccess, MachineExecutor, ReviewRequest } from '@eng/core';
import { testReviewEngine } from '@eng/testing';
import { boxCommand, boxHome, readerCommand } from './box';
import { createReviewEngine } from './engine';
import { addShellPath, limited, loadUserShellPath } from './limited';
import { createLocalExecutor, git } from './local-machine';
import { createReviewTools } from './survey';
import { agy } from './tools/agy';
import { codex } from './tools/codex';

const readerPath = join(import.meta.dir, 'reader.pl');

/** Minimal fake `bwrap` for unit/contract tests where nested Linux user namespaces are unavailable. */
const fakeBwrapScript = `#!/usr/bin/env bun
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const stateDir = process.env.FAKE_BOX_STATE!;
const raw = process.argv.slice(2);
const sep = raw.indexOf('--');
const flags = sep >= 0 ? raw.slice(0, sep) : [];
const cmd = sep >= 0 ? raw.slice(sep + 1) : [];

const binds: { ro: boolean; src: string; dest: string }[] = [];
const env: Record<string, string> = { FAKE_BOX_STATE: stateDir, PATH: process.env.PATH ?? '' };
for (let i = 0; i < flags.length; i += 1) {
  const flag = flags[i];
  if (flag === '--ro-bind' || flag === '--bind') {
    binds.push({ ro: flag === '--ro-bind', src: flags[i + 1] ?? '', dest: flags[i + 2] ?? '' });
    i += 2;
  } else if (flag === '--setenv') {
    const key = flags[i + 1] ?? '';
    if (key !== 'PATH') env[key] = flags[i + 2] ?? '';
    i += 2;
  }
}
const homeBind = binds.find((b) => b.dest === '/home/review');
if (homeBind) env.FAKE_BOX_HOME = homeBind.src;
const settingsBinds = binds.filter((b) => b.ro && b.dest.startsWith('/home/review/'));
env.FAKE_BOX_SETTINGS = JSON.stringify(Object.fromEntries(settingsBinds.map((b) => [b.dest, b.src])));

appendFileSync(join(stateDir, 'bwrap.jsonl'), JSON.stringify({ flags, cmd }) + '\\n');
const proc = Bun.spawn(cmd, { env, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' });
process.exit(await proc.exited);
`;

/** Fake `codex` binary exercising JSONL review, MCP reader calls, resume, and errors. */
const fakeCodexScript = `#!/usr/bin/env bun
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.179.0');
  process.exit(0);
}
const stateDir = process.env.FAKE_BOX_STATE!;
const boxHomeDir = process.env.FAKE_BOX_HOME!;
const settingsMap: Record<string, string> = JSON.parse(process.env.FAKE_BOX_SETTINGS ?? '{}');
const configSrc = settingsMap['/home/review/.codex/config.toml'];
const configText = configSrc && existsSync(configSrc) ? readFileSync(configSrc, 'utf8') : '';
const stdin = await Bun.stdin.text();

appendFileSync(
  join(stateDir, 'codex.jsonl'),
  JSON.stringify({ args, configText, stdin, home: process.env.HOME }) + '\\n',
);

const modeFile = join(stateDir, 'mode.json');
const mode = existsSync(modeFile) ? JSON.parse(readFileSync(modeFile, 'utf8')) : {};
if (mode.hold) {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'thr-hold' }));
  await new Promise(() => {});
}
if (mode.error) {
  console.log(JSON.stringify({ type: 'turn.failed', error: { message: mode.error } }));
  process.exit(1);
}

const isResume = args[0] === 'exec' && args[1] === 'resume';
const threadsFile = join(boxHomeDir, 'threads.json');
if (isResume) {
  const requested = args[args.length - 2];
  const saved: string[] = existsSync(threadsFile) ? JSON.parse(readFileSync(threadsFile, 'utf8')) : [];
  if (!saved.includes(requested)) {
    console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'No rollout found for ' + requested } }));
    process.exit(1);
  }
  console.log(JSON.stringify({ type: 'thread.started', thread_id: requested }));
  console.log(JSON.stringify({
    type: 'item.completed',
    item: { type: 'agent_message', text: 'Codex follow-up answer for ' + requested },
  }));
  console.log(JSON.stringify({ type: 'turn.completed' }));
  process.exit(0);
}

const threadId = 'thr-' + Math.random().toString(36).slice(2, 8);
mkdirSync(boxHomeDir, { recursive: true });
writeFileSync(threadsFile, JSON.stringify([threadId]));
console.log(JSON.stringify({ type: 'thread.started', thread_id: threadId }));
console.log(JSON.stringify({
  type: 'item.started',
  item: { type: 'mcp_tool_call', server: 'code', tool: 'read_file', arguments: { path: 'src/retry.ts' } },
}));
const ticketMatch = /Key: ([A-Z]+-\\d+)/.exec(stdin);
const review = {
  summary: 'Codex reviewed the retry loop.',
  verdict: 'request_changes',
  ticketCoverage: ticketMatch
    ? {
        ticketKey: ticketMatch[1],
        ticketTitle: 'Prevent double refund',
        requirements: [{ requirement: 'Idempotency key', status: 'missing', note: 'Missing.' }],
      }
    : null,
  findings: [
    {
      severity: 'critical',
      place: { kind: 'lines', path: 'src/retry.ts', side: 'new', start: 2, end: 2 },
      text: 'Pass an idempotency key.',
      explanation: 'Retries can charge twice.',
      evidence: 'src/retry.ts:2',
      suggestion: 'Pass orderId.',
      possibleDuplicateOf: null,
    },
  ],
};
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(review) } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
`;

/** Fake `agy` binary exercising stream-json review, MCP progress, conversation resume, and errors. */
const fakeAgyScript = `#!/usr/bin/env bun
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('1.6.4');
  process.exit(0);
}
const stateDir = process.env.FAKE_BOX_STATE!;
const boxHomeDir = process.env.FAKE_BOX_HOME!;
const settingsMap: Record<string, string> = JSON.parse(process.env.FAKE_BOX_SETTINGS ?? '{}');
const agentSrc = settingsMap['/home/review/.gemini/config/agents/reviewer.md'];
const mcpSrc = settingsMap['/home/review/.gemini/config/mcp_config.json'];
const agentText = agentSrc && existsSync(agentSrc) ? readFileSync(agentSrc, 'utf8') : '';
const mcpText = mcpSrc && existsSync(mcpSrc) ? readFileSync(mcpSrc, 'utf8') : '';
const stdin = await Bun.stdin.text();
const firstLine = stdin.trim().split('\\n')[0] ?? '{}';
const prompt = JSON.parse(firstLine)?.message?.content ?? '';

appendFileSync(
  join(stateDir, 'agy.jsonl'),
  JSON.stringify({ args, agentText, mcpText, prompt, home: process.env.HOME }) + '\\n',
);

const modeFile = join(stateDir, 'mode.json');
const mode = existsSync(modeFile) ? JSON.parse(readFileSync(modeFile, 'utf8')) : {};
if (mode.hold) {
  console.log(JSON.stringify({ event: 'init', init: { model: 'gemini-4-neon-low' } }));
  await new Promise(() => {});
}
if (mode.error) {
  console.log(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: mode.error } }));
  process.exit(1);
}

const convIdx = args.indexOf('--conversation');
const convsFile = join(boxHomeDir, 'convs.json');
if (convIdx >= 0) {
  const convId = args[convIdx + 1];
  const saved: string[] = existsSync(convsFile) ? JSON.parse(readFileSync(convsFile, 'utf8')) : [];
  if (!saved.includes(convId)) {
    console.log(JSON.stringify({
      event: 'result',
      result: { status: 'ERROR', error: 'conversation ' + convId + ' not found' },
    }));
    process.exit(1);
  }
  console.log(JSON.stringify({ event: 'init', init: { model: 'gemini-4-neon-low' } }));
  console.log(JSON.stringify({
    event: 'step_update',
    step_update: { step_type: 'agent_response', text_delta: 'Antigravity ' },
  }));
  console.log(JSON.stringify({
    event: 'step_update',
    step_update: { step_type: 'agent_response', text_delta: 'follow-up answer.' },
  }));
  console.log(JSON.stringify({
    event: 'result',
    result: { conversation_id: convId, status: 'SUCCESS', response: 'Antigravity follow-up answer.' },
  }));
  process.exit(0);
}

const convId = 'conv-' + Math.random().toString(36).slice(2, 8);
mkdirSync(boxHomeDir, { recursive: true });
writeFileSync(convsFile, JSON.stringify([convId]));
console.log(JSON.stringify({ event: 'init', init: { model: 'gemini-4-neon-low' } }));
console.log(JSON.stringify({
  event: 'step_update',
  step_update: {
    step_type: 'tool',
    state: 'ACTIVE',
    tool_info: { parameters: { ToolName: 'read_file', Arguments: { path: 'src/retry.ts' } } },
  },
}));
const ticketMatch = /Key: ([A-Z]+-\\d+)/.exec(prompt);
const output = {
  summary: 'Antigravity checked the retry loop.',
  verdict: 'request_changes',
  ticketCoverage: ticketMatch
    ? {
        ticketKey: ticketMatch[1],
        ticketTitle: 'Prevent double refund',
        requirements: [{ requirement: 'Idempotency key', status: 'missing', note: 'Missing.' }],
      }
    : null,
  findings: [
    {
      severity: 'not_blocking',
      place: { kind: 'lines', path: 'src/retry.ts', side: 'new', start: 2, end: 2 },
      text: 'Add an idempotency key.',
      explanation: 'Prevents double charge.',
      evidence: 'src/retry.ts:2',
      suggestion: null,
      possibleDuplicateOf: null,
    },
  ],
};
console.log(JSON.stringify({
  event: 'result',
  result: { conversation_id: convId, status: 'SUCCESS', structured_output: output },
}));
`;

async function createBoxedFixture(tool: 'codex' | 'agy') {
  const root = await mkdtemp(join(tmpdir(), `eng-${tool}-test-`));
  const home = join(root, 'home');
  const binDir = join(root, 'bin');
  const stateDir = join(root, 'box-state');
  const checkout = join(home, 'web');
  await mkdir(binDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });
  await mkdir(join(checkout, 'src'), { recursive: true });
  await mkdir(join(home, '.local/share/eng-system/acme/library/skills/check'), { recursive: true });

  await writeFile(join(binDir, 'bwrap'), fakeBwrapScript);
  await chmod(join(binDir, 'bwrap'), 0o755);
  const program = join(binDir, tool);
  await writeFile(program, tool === 'codex' ? fakeCodexScript : fakeAgyScript);
  await chmod(program, 0o755);

  const signInFile = tool === 'codex' ? codex.signInFile : agy.signInFile;
  await Bun.write(join(home, signInFile), '{"token":"fake"}');

  await Bun.write(
    join(checkout, 'src/retry.ts'),
    'export function retry() {\n  return sendRefund(1);\n}\n',
  );
  git(checkout, ['init', '-q'], home);
  git(checkout, ['add', '.'], home);
  git(checkout, ['commit', '-qm', 'retry'], home);
  const headCommit = git(checkout, ['rev-parse', 'HEAD'], home);

  const rawExecutor = createLocalExecutor(home);
  const pathWithFakes = `${binDir}:${process.env.PATH ?? ''}`;
  const executor: MachineExecutor = {
    ...rawExecutor,
    run: (machine, command) =>
      rawExecutor.run(machine, {
        ...command,
        env: { PATH: pathWithFakes, FAKE_BOX_STATE: stateDir, ...command.env },
      }),
    stream: (machine, command) =>
      rawExecutor.stream(machine, {
        ...command,
        env: { PATH: pathWithFakes, FAKE_BOX_STATE: stateDir, ...command.env },
      }),
  };

  const machine: MachineAccess = { id: 'm1', device: 'hub', login: null };
  const engine = createReviewEngine(executor, { programs: { [tool]: program } });

  const makeReviewRequest = (overrides: Partial<ReviewRequest> = {}): ReviewRequest => ({
    reviewId: 'rev-1',
    workspaceId: 'acme',
    machine,
    checkoutFolder: checkout,
    claudeFolder: null,
    tool,
    model: tool === 'codex' ? 'gpt-5.6-luna' : 'gemini-4-neon-low',
    effort: tool === 'codex' ? 'low' : null,
    library: {
      folder: '.local/share/eng-system/acme/library',
      rules: 'Check idempotency.',
      skills: [
        {
          name: 'check',
          description: 'Check retries',
          path: 'skills/check/SKILL.md',
          otherFiles: ['skills/check/diagram.png'],
        },
      ],
    },
    reviewRules: 'Review carefully.',
    earlierFindings: [],
    acceptedFixes: [],
    headCommit,
    baseBranch: 'main',
    change: {
      title: 'WEB-42 Retry refunds',
      description: 'Retry on timeout.',
      sourceBranch: 'fix/WEB-42',
      targetBranch: 'main',
    },
    diff: 'diff --git a/src/retry.ts b/src/retry.ts\n@@ -1,3 +1,3 @@\n export function retry() {\n+  return sendRefund(1);\n }',
    existingComments: [],
    ticket: null,
    onProgress: () => {},
    ...overrides,
  });

  const readJsonl = async <T>(name: string): Promise<T[]> => {
    const file = join(stateDir, name);
    if (!(await exists(file))) return [];
    return (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };

  return {
    root,
    home,
    stateDir,
    engine,
    makeReviewRequest,
    readJsonl,
    setMode: (mode: Record<string, unknown>) =>
      writeFile(join(stateDir, 'mode.json'), JSON.stringify(mode)),
    expireSessions: () =>
      rm(join(home, '.local/share/eng-system/acme/review-conversations'), {
        recursive: true,
        force: true,
      }),
    stop: () => rm(root, { recursive: true, force: true }),
  };
}

// Run the shared ReviewEngine contract suite against both Codex and Antigravity.
testReviewEngine('Codex', async () => {
  const fixture = await createBoxedFixture('codex');
  return {
    engine: fixture.engine,
    makeReviewRequest: fixture.makeReviewRequest,
    holdNextReview: () => void fixture.setMode({ hold: true }),
    expireSessions: () => void fixture.expireSessions(),
    stop: fixture.stop,
  };
});

testReviewEngine('Antigravity', async () => {
  const fixture = await createBoxedFixture('agy');
  return {
    engine: fixture.engine,
    makeReviewRequest: fixture.makeReviewRequest,
    holdNextReview: () => void fixture.setMode({ hold: true }),
    expireSessions: () => void fixture.expireSessions(),
    stop: fixture.stop,
  };
});

describe('reader.pl MCP server', () => {
  let root: string;
  let checkout: string;
  let library: string;
  let outsideSecret: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'eng-reader-test-'));
    checkout = join(root, 'checkout');
    library = join(root, 'library');
    outsideSecret = join(root, 'secret.txt');
    await mkdir(join(checkout, 'src'), { recursive: true });
    await mkdir(join(checkout, '.git'), { recursive: true });
    await mkdir(join(library, 'skills/check'), { recursive: true });
    await writeFile(outsideSecret, 'OUTSIDE_SECRET_VALUE');
    await writeFile(join(checkout, '.git/config'), 'GIT_INTERNAL_CONFIG');
    await writeFile(join(checkout, 'src/math.ts'), 'line1\nexport const answer = 42;\nline3\n');
    await writeFile(
      join(checkout, 'src/bin.dat'),
      Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]),
    );
    await symlink(outsideSecret, join(checkout, 'escape-link.txt'));
    await writeFile(join(library, 'skills/check/SKILL.md'), 'WORKSPACE_SKILL_TEXT\n');
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  async function askReader(messages: object[]) {
    const proc = Bun.spawn(['/usr/bin/perl', readerPath, checkout, library], {
      stdin: new Response(`${messages.map((m) => JSON.stringify(m)).join('\n')}\n`),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [code, out] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
    expect(code).toBe(0);
    return out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  test('lists, searches and reads checkout + library while refusing outside files, symlinks, .git and binaries', async () => {
    const responses = await askReader([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'list_files', arguments: {} },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'search_files', arguments: { pattern: 'answer' } },
      },
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: 'src/math.ts', start: 2, end: 2 } },
      },
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: join(library, 'skills/check/SKILL.md') } },
      },
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: outsideSecret } },
      },
      {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: '../secret.txt' } },
      },
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: 'escape-link.txt' } },
      },
      {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: '.git/config' } },
      },
      {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: 'src/bin.dat' } },
      },
    ]);
    const textOf = (id: number) =>
      responses.find((r) => r.id === id)?.result?.content?.[0]?.text ?? '';
    const isErr = (id: number) => responses.find((r) => r.id === id)?.result?.isError;

    expect(responses[0]?.result?.serverInfo?.name).toBe('code');
    expect(responses[1]?.result?.tools.map((t: { name: string }) => t.name)).toEqual([
      'list_files',
      'search_files',
      'read_file',
    ]);
    // Lists checkout files without symlinks or .git.
    expect(textOf(3)).toContain('src/math.ts');
    expect(textOf(3)).not.toContain('escape-link.txt');
    expect(textOf(3)).not.toContain('.git');
    // Search & read in checkout and workspace library succeed.
    expect(textOf(4)).toContain('src/math.ts:2: export const answer = 42;');
    expect(textOf(5)).toBe('2\texport const answer = 42;\n');
    expect(textOf(6)).toContain('WORKSPACE_SKILL_TEXT');
    // Outside path, traversal, symlink escape, .git, and binary are all refused.
    for (const id of [7, 8, 9, 10, 11]) {
      expect(isErr(id)).toBe(true);
      expect(textOf(id)).not.toContain('OUTSIDE_SECRET_VALUE');
      expect(textOf(id)).not.toContain('GIT_INTERNAL_CONFIG');
    }
  });
});

describe('boxed tools: isolation, notGiven, concurrent follow-ups and failures', () => {
  test('codex runs in bwrap with locked-down config, reports notGiven binary skill files, and supports concurrent follow-ups', async () => {
    const fixture = await createBoxedFixture('codex');
    try {
      const result = await fixture.engine.review(
        fixture.makeReviewRequest({ reviewId: 'codex-1' }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok || !result.value.sessionId) return;
      expect(result.value.notGiven).toEqual(['skills/check/diagram.png']);

      const [bwrapCall] = await fixture.readJsonl<{ flags: string[] }>('bwrap.jsonl');
      expect(bwrapCall?.flags).toContain('--unshare-all');
      expect(bwrapCall?.flags).toContain('--share-net');
      expect(bwrapCall?.flags).toContain('--die-with-parent');
      expect(bwrapCall?.flags).toContain('--clearenv');

      const [codexCall] = await fixture.readJsonl<{ args: string[]; configText: string }>(
        'codex.jsonl',
      );
      expect(codexCall?.args).toContain('--strict-config');
      expect(codexCall?.args).toContain('--ignore-rules');
      expect(codexCall?.args).toContain('--no-subagents');
      expect(codexCall?.configText).toContain('sandbox_mode = "read-only"');
      expect(codexCall?.configText).toContain('approval_policy = "never"');
      expect(codexCall?.configText).toContain('web_search = "disabled"');
      expect(codexCall?.configText).toContain('shell_tool = false');
      expect(codexCall?.configText).toContain('Check idempotency.');

      // Concurrent follow-ups each copy the saved conversation folder and succeed without colliding.
      const base = fixture.makeReviewRequest({ reviewId: 'codex-1' });
      const [fu1, fu2] = await Promise.all([
        fixture.engine.followUp({
          ...base,
          turnId: 'turn-a',
          sessionId: result.value.sessionId,
          context: {
            place: { kind: 'change' },
            finding: null,
            codeExcerpt: null,
            previousMessages: [],
          },
          question: 'First?',
          onChunk: () => {},
        }),
        fixture.engine.followUp({
          ...base,
          turnId: 'turn-b',
          sessionId: result.value.sessionId,
          context: {
            place: { kind: 'change' },
            finding: null,
            codeExcerpt: null,
            previousMessages: [],
          },
          question: 'Second?',
          onChunk: () => {},
        }),
      ]);
      expect(fu1.ok && fu2.ok).toBe(true);
      const worktreesRoot = join(fixture.home, '.local/share/eng-system/acme/review-worktrees');
      expect(await readdir(worktreesRoot)).toEqual([]);
    } finally {
      await fixture.stop();
    }
  });

  test('agy runs in bwrap with restricted reviewer agent, reports notGiven, and explains keyring/auth failures', async () => {
    const fixture = await createBoxedFixture('agy');
    try {
      const result = await fixture.engine.review(fixture.makeReviewRequest({ reviewId: 'agy-1' }));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.notGiven).toEqual(['skills/check/diagram.png']);
      expect(result.value.model).toBe('gemini-4-neon-low');

      const [agyCall] = await fixture.readJsonl<{
        args: string[];
        agentText: string;
        mcpText: string;
      }>('agy.jsonl');
      expect(agyCall?.args).toContain('--no-server');
      expect(agyCall?.args).toContain('--disable-slash-commands');
      expect(agyCall?.args).toContain('reviewer');
      expect(agyCall?.agentText).toContain('excludeDefaultComponents: true');
      expect(agyCall?.agentText).toContain('tools: [finish]');
      expect(agyCall?.agentText).toContain('Check idempotency.');
      expect(agyCall?.mcpText).toContain('reader.pl');

      // Authentication failure (e.g. keyring-held token unavailable inside bwrap) gives actionable guidance.
      await fixture.setMode({ error: 'authentication failed or timed out' });
      const failedAuth = await fixture.engine.review(
        fixture.makeReviewRequest({ reviewId: 'agy-auth' }),
      );
      expect(failedAuth.ok).toBe(false);
      if (!failedAuth.ok) {
        expect(failedAuth.problem.kind).toBe('failed');
        if (failedAuth.problem.kind === 'failed') {
          expect(failedAuth.problem.message).toContain('Antigravity is not signed in on hub');
          expect(failedAuth.problem.message).toContain('keyring');
        }
      }

      // Unproven tools are refused cleanly.
      const unprovenRes = await fixture.engine.review(
        fixture.makeReviewRequest({ tool: 'gemini' as ReviewTool }),
      );
      expect(unprovenRes).toEqual({
        ok: false,
        problem: { kind: 'failed', message: "The hub can't review with Gemini CLI yet." },
      });
    } finally {
      await fixture.stop();
    }
  });
});

describe('createReviewTools survey and model listing', () => {
  let root: string;
  let home: string;
  let binDir: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'eng-survey-test-'));
    home = join(root, 'home');
    binDir = join(root, 'bin');
    await mkdir(home, { recursive: true });
    await mkdir(binDir, { recursive: true });
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  const machine: MachineAccess = { id: 'm1', device: 'laptop', login: null };

  async function putBin(name: string, body: string) {
    const file = join(binDir, name);
    await writeFile(file, `#!/bin/sh\n${body}\n`);
    await chmod(file, 0o755);
  }

  function makeExecutor() {
    const raw = createLocalExecutor(home);
    return {
      run: (m: MachineAccess, cmd: Parameters<MachineExecutor['run']>[1]) =>
        raw.run(m, { ...cmd, env: { PATH: `${binDir}:/usr/bin:/bin`, ...cmd.env } }),
    };
  }

  test('checks versions, enforces Claude minimum version, detects bwrap failure, and rejects unproven tools without touching credentials', async () => {
    // Old Claude (< 2.1.259) must NOT be offered.
    await putBin('claude', 'echo "2.1.200 (Claude Code)"');
    await putBin('codex', 'echo "codex-cli 0.179.0"');
    await putBin('agy', 'echo "1.6.4"');
    await putBin('gemini', 'echo "0.71.1"');
    // Simulate a broken bwrap (e.g. missing user namespaces or macOS).
    await putBin('bwrap', 'echo "bwrap: Creating new namespace failed" >&2; exit 1');
    await Bun.write(join(home, '.claude/.credentials.json'), '{"secret":"untouched"}');
    await Bun.write(join(home, '.codex/auth.json'), '{"secret":"untouched"}');

    const survey = createReviewTools(makeExecutor());
    const found = await survey.find(machine, { claudeFolder: null });
    expect(found.ok).toBe(true);
    if (!found.ok) return;

    const byTool = new Map(found.value.map((f) => [f.tool, f]));
    expect(byTool.get('claude')).toMatchObject({
      version: '2.1.200',
      signedIn: true,
      canReview: false,
    });
    expect(byTool.get('claude')?.problem).toContain('2.1.259');
    expect(byTool.get('codex')).toMatchObject({
      version: '0.179.0',
      signedIn: true,
      canReview: false,
    });
    expect(byTool.get('codex')?.problem).toContain('Bubblewrap');
    expect(byTool.get('agy')?.canReview).toBe(false);
    expect(byTool.get('gemini')).toMatchObject({
      version: '0.71.1',
      canReview: false,
    });
    expect(byTool.get('gemini')?.problem).toContain("can't yet keep Gemini CLI");

    // Upgrade Claude to 2.1.358 -> now offered!
    await putBin('claude', 'echo "2.1.358 (Claude Code)"');
    const upgraded = await survey.find(machine, { claudeFolder: null });
    expect(upgraded.ok && upgraded.value.find((f) => f.tool === 'claude')).toMatchObject({
      version: '2.1.358',
      signedIn: true,
      canReview: true,
      problem: null,
    });
    // Credential files untouched.
    expect(await readFile(join(home, '.claude/.credentials.json'), 'utf8')).toBe(
      '{"secret":"untouched"}',
    );
  });

  test('lists models for Claude (static), Codex (JSON), and Antigravity (TSV), and handles errors', async () => {
    await putBin(
      'codex',
      `cat <<'JSON'
{"models":[
  {"slug":"gpt-5.6-luna","display_name":"GPT-5.6 Luna","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]},
  {"slug":"hidden-model","visibility":"hide","supported_reasoning_levels":[]}
]}
JSON`,
    );
    await putBin(
      'agy',
      `printf 'gemini-4-neon-low\\tGemini Neon (Low)\\ngemini-4-neon-high\\tGemini Neon (High)\\n'`,
    );

    const survey = createReviewTools(makeExecutor());
    const claudeModels = await survey.models(machine, 'claude');
    expect(claudeModels.ok && claudeModels.value.some((m) => m.id === 'sonnet')).toBe(true);

    const codexModels = await survey.models(machine, 'codex');
    expect(codexModels).toEqual({
      ok: true,
      value: [{ id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', efforts: ['low', 'high'] }],
    });

    const agyModels = await survey.models(machine, 'agy');
    expect(agyModels).toEqual({
      ok: true,
      value: [
        { id: 'gemini-4-neon-low', name: 'Gemini Neon (Low)', efforts: [] },
        { id: 'gemini-4-neon-high', name: 'Gemini Neon (High)', efforts: [] },
      ],
    });

    // Unproven tool returns empty list.
    expect(await survey.models(machine, 'pi')).toEqual({ ok: true, value: [] });

    // Malformed output produces a clean failure.
    await putBin('codex', 'echo "not json"');
    const bad = await survey.models(machine, 'codex');
    expect(bad).toEqual({
      ok: false,
      problem: {
        kind: 'failed',
        message: 'Codex listed its models in a way that the hub does not understand.',
      },
    });
  });

  test('detects keyring-backed Antigravity sign-in and shims that require real HOME', async () => {
    await putBin(
      'agy',
      `if [ "$1" = "login" ] && [ "$2" = "--status" ]; then echo "Signed in via keyring"; exit 0; fi
echo "1.6.5"`,
    );
    await putBin('bwrap', 'echo "1.6.5"');
    // Simulate a mise/volta shim that only works when HOME points at the user home.
    await Bun.write(join(home, '.shim-ok'), '1');
    await putBin('opencode', '[ -f "$HOME/.shim-ok" ] && echo "2.6.6" || exit 1');
    await Bun.write(join(home, '.local/share/opencode/auth.json'), '{"ok":true}');

    const survey = createReviewTools(makeExecutor());
    const found = await survey.find(machine, { claudeFolder: null });
    expect(found.ok).toBe(true);
    if (!found.ok) return;

    const agyFound = found.value.find((item) => item.tool === 'agy');
    expect(agyFound).toMatchObject({
      version: '1.6.5',
      signedIn: true,
      canReview: false,
    });
    expect(agyFound?.problem).toContain('signed in through the system keyring');
    expect(agyFound?.problem).toContain('DBUS_SESSION_BUS_ADDRESS= agy login');

    const opencodeFound = found.value.find((item) => item.tool === 'opencode');
    expect(opencodeFound).toMatchObject({
      version: '2.6.6',
      signedIn: true,
    });
  });

  const isRunning = async (pidFile: string) => {
    const pid = Number(await readFile(pidFile, 'utf8'));
    const { stdout } = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]);
    return stdout.toString().trim() !== '' && !stdout.toString().startsWith('Z');
  };

  test('one tool that hangs is ended with what it started, and the others are still found', async () => {
    const child = join(root, 'child');
    await putBin('agy', `sleep 60 & echo $! > ${child}; wait`);
    await putBin('claude', 'echo "2.1.358 (Claude Code)"');
    await Bun.write(join(home, '.claude/.credentials.json'), '{}');
    const executor = makeExecutor();
    const survey = createReviewTools({
      run: (on, command) =>
        // Only looking for the tools matters here, and not the sandbox that is tried afterwards.
        command.args?.[1]?.includes('look_for')
          ? executor.run(on, command)
          : Promise.resolve({ ok: false as const, problem: 'no_answer' as const }),
    });
    const found = await survey.find(machine, { claudeFolder: null });
    if (!found.ok) throw new Error(found.problem);
    const byTool = new Map(found.value.map((item) => [item.tool, item]));
    expect(byTool.get('claude')).toMatchObject({ version: '2.1.358', canReview: true });
    expect(byTool.get('agy')).toMatchObject({ signedIn: null, version: null, canReview: false });
    expect(await isRunning(child)).toBe(false);
  }, 20_000);

  test('a startup file that hangs is ended with the programs it started', async () => {
    const [child, left] = [join(root, 'child'), join(root, 'left')];
    await putBin(
      'my-shell',
      `(sleep 60 & echo $! > ${left}); sleep 60 & echo $! > ${child}; echo "PATH=/from/startup"; wait`,
    );
    const ran = await makeExecutor().run(machine, {
      program: '/bin/sh',
      args: ['-c', `${limited}${addShellPath}echo "$PATH"`],
      env: { SHELL: join(binDir, 'my-shell') },
      timeoutMs: 15_000,
    });
    if (!ran.ok) throw new Error(ran.problem);
    expect(new TextDecoder().decode(ran.value.output)).toStartWith('/from/startup:');
    expect(await isRunning(child)).toBe(false);
    expect(await isRunning(left)).toBe(false);
  }, 20_000);

  test('the startup files of the user are left alone in another home', async () => {
    const trace = join(root, 'trace');
    await putBin('my-shell', `echo ran > ${trace}`);
    const ran = await makeExecutor().run(machine, {
      program: '/bin/sh',
      args: ['-c', loadUserShellPath],
      env: { SHELL: join(binDir, 'my-shell') },
      timeoutMs: 15_000,
    });
    expect(ran).toMatchObject({ ok: true });
    expect(await exists(trace)).toBe(false);
  });

  test('tells how asking a tool for its usage ended, and finds the last limits of Codex', async () => {
    await putBin('agy', 'echo "agy: backend unavailable" >&2; exit 3');
    const sessions = join(home, '.codex/sessions/2026/12/29');
    await mkdir(sessions, { recursive: true });
    await writeFile(
      join(sessions, 'a.jsonl'),
      '{"timestamp":"2026-12-20T10:00:00.000Z","payload":{"rate_limits":{"plan_type":"pro","primary":{"used_percent":91,"window_minutes":300,"resets_at":1}}}}\n',
    );
    const probed = await createReviewTools(makeExecutor()).probeUsage?.(machine, {
      claudeFolder: null,
    });
    if (!probed?.ok) throw new Error('not probed');
    expect(probed.value).toContain('agy: backend unavailable');
    expect(probed.value).toContain('===AGY_EXIT:3===');
    expect(probed.value).toContain('LIMITS_AT:2026-12-20T10:00:00.000Z');
    expect(probed.value).toContain('"used_percent":91');
  });
});

test('boxCommand builds isolated bwrap invocation and readerCommand targets Perl reader', () => {
  const cmd = boxCommand({
    tool: { program: 'codex', packageFile: 'codex-package.json', signInFile: '.codex/auth.json' },
    state: '/tmp/state',
    copyOf: null,
    files: '/tmp/files',
    checkout: '/tmp/checkout',
    library: '/tmp/library',
    args: ['exec', '--json', '-'],
  });
  expect(cmd.program).toBe('/bin/sh');
  expect(cmd.args?.[1]).toContain(
    '--unshare-all --share-net --die-with-parent --new-session --clearenv',
  );
  expect(cmd.args?.[1]).toContain(`--setenv HOME ${boxHome}`);
  expect(cmd.args?.[1]).toContain('--dir /work --chdir /work --ro-bind /usr /usr');
  expect(readerCommand('/tmp/files', '/tmp/checkout', '/tmp/library')).toEqual([
    '/usr/bin/perl',
    '/tmp/files/reader.pl',
    '/tmp/checkout',
    '/tmp/library',
  ]);
});
