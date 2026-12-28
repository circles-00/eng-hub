import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmod, exists, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command, MachineAccess, MachineExecutor, ReviewRequest } from '@eng/core';
import { testReviewEngine } from '@eng/testing';
import { createClaudeReviewEngine } from './engine';

/** Minimal local MachineExecutor for testing the Claude review adapter in isolation. */
function createLocalExecutor(home: string): MachineExecutor {
  const resolveFolder = (folder: string | undefined) => {
    if (!folder || folder === '.') return home;
    return folder.startsWith('/') ? folder : join(home, folder);
  };
  const envOf = (command: Command): Record<string, string> => ({
    PATH: process.env.PATH ?? '',
    HOME: home,
    ...command.env,
  });

  return {
    async run(_machine, command) {
      const proc = Bun.spawn([command.program, ...(command.args ?? [])], {
        cwd: resolveFolder(command.folder),
        env: envOf(command),
        stdin: command.input ? new Response(command.input) : 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [exitCode, stdoutBuf, stderrText] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).arrayBuffer(),
        new Response(proc.stderr).text(),
      ]);
      return {
        ok: true,
        value: {
          exitCode,
          output: new Uint8Array(stdoutBuf),
          errors: stderrText,
        },
      };
    },
    async stream(_machine, command) {
      const proc = Bun.spawn([command.program, ...(command.args ?? [])], {
        cwd: resolveFolder(command.folder),
        env: envOf(command),
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
        detached: true,
      });
      return {
        ok: true,
        value: {
          output: proc.stdout,
          async write(input) {
            proc.stdin.write(input);
            await proc.stdin.flush();
          },
          endInput() {
            void proc.stdin.end();
          },
          ended: Promise.all([proc.exited, new Response(proc.stderr).text()]).then(
            ([exitCode, errors]) => ({ ok: true, value: { exitCode, errors } }),
          ),
          stop() {
            process.kill(-proc.pid, 'SIGKILL');
          },
        },
      };
    },
    writeFolder: async () => ({ ok: true, value: undefined }),
    readFolder: async () => ({ ok: true, value: { files: [], leftOut: 0 } }),
    forwardSocket: async () => ({ ok: false, problem: 'failed' }),
    disconnect() {},
  };
}

function git(cwd: string, args: string[], home: string): string {
  const result = Bun.spawnSync(['git', ...args], {
    cwd,
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      GIT_AUTHOR_NAME: 'Sam',
      GIT_AUTHOR_EMAIL: 'sam@example.com',
      GIT_COMMITTER_NAME: 'Sam',
      GIT_COMMITTER_EMAIL: 'sam@example.com',
    },
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

/** Executable fake `claude` script recording invocations and emitting realistic stream-json. */
const fakeClaudeScript = `#!/usr/bin/env bun
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const stateDir = process.env.FAKE_CLAUDE_STATE!;
const args = process.argv.slice(2);
const stdin = await Bun.stdin.text();
const record = {
  args,
  cwd: process.cwd(),
  claudeConfigDir: process.env.CLAUDE_CONFIG_DIR ?? null,
  git: Object.entries(process.env).filter(([name]) => name.startsWith('GIT_')).sort(),
  stdin,
};
appendFileSync(join(stateDir, 'invocations.jsonl'), JSON.stringify(record) + '\\n');

const modeFile = join(stateDir, 'mode.json');
const mode = existsSync(modeFile) ? JSON.parse(readFileSync(modeFile, 'utf8')) : {};

if (mode.hold) {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-hold' }));
  await new Promise(() => {});
}

const resumeIdx = args.indexOf('--resume');
if (resumeIdx >= 0) {
  const sessionId = args[resumeIdx + 1];
  const sessionsFile = join(stateDir, 'sessions.json');
  const sessions: string[] = existsSync(sessionsFile) ? JSON.parse(readFileSync(sessionsFile, 'utf8')) : [];
  if (!sessions.includes(sessionId)) {
    console.log(JSON.stringify({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: 'No conversation found with session ID: ' + sessionId,
    }));
    process.exit(1);
  }
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId + '-fork' }));
  for (const chunk of ['The retry loop ', 'sends the payment request ', 'without an idempotency key.']) {
    console.log(JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } },
    }));
  }
  console.log(JSON.stringify({
    type: 'result',
    subtype: 'success',
    session_id: sessionId + '-fork',
    result: 'The retry loop sends the payment request without an idempotency key.',
  }));
  process.exit(0);
}

if (mode.fail) {
  console.error('Simulated Claude failure');
  process.exit(2);
}

if (mode.badJson) {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: 's1', result: 'not json' }));
  process.exit(0);
}

const sessionId = 'sess-' + Math.random().toString(36).slice(2, 8);
const sessionsFile = join(stateDir, 'sessions.json');
const sessions: string[] = existsSync(sessionsFile) ? JSON.parse(readFileSync(sessionsFile, 'utf8')) : [];
sessions.push(sessionId);
writeFileSync(sessionsFile, JSON.stringify(sessions));

console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId }));
console.log(JSON.stringify({
  type: 'assistant',
  message: {
    content: [{ type: 'tool_use', name: 'Read', input: { file_path: join(process.cwd(), 'src/retry.ts') } }],
  },
}));

const ticketMatch = /Key: ([A-Z]+-\\d+)/.exec(stdin);
const ticketTitleMatch = /Title: ([^\\n]+)/.exec(stdin.slice(stdin.indexOf('Key:')));
const structured_output = {
  summary: 'Checked the retry loop at head commit.',
  verdict: 'request_changes',
  ticketCoverage: ticketMatch
    ? {
        ticketKey: ticketMatch[1],
        ticketTitle: ticketTitleMatch?.[1]?.trim() ?? 'Ticket',
        requirements: [
          {
            requirement: 'Send an idempotency key on retries',
            status: 'missing',
            note: 'sendRefund is called without an idempotency key.',
          },
        ],
      }
    : null,
  findings: [
    {
      severity: 'not_blocking',
      place: { kind: 'lines', path: 'src/retry.ts', side: 'new', start: 2, end: 2 },
      text: '[not blocking] Pass an idempotency key so retries cannot charge twice.',
      explanation: 'Timeouts do not guarantee the provider dropped the first attempt.',
      evidence: 'src/retry.ts line 2 calls sendRefund(id) in a loop.',
      suggestion: 'Pass an idempotencyKey derived from orderId.',
      possibleDuplicateOf: null,
    },
  ],
};

console.log(JSON.stringify({
  type: 'result',
  subtype: 'success',
  session_id: sessionId,
  structured_output: { ...structured_output, ...mode.output },
}));
`;

async function createRealFixture() {
  const root = await mkdtemp(join(tmpdir(), 'eng-claude-test-'));
  const home = join(root, 'home');
  const origin = join(root, 'origin.git');
  const checkout = join(home, 'web');
  const stateDir = join(root, 'claude-state');
  const fakeClaude = join(root, 'fake-claude');
  await Bun.write(join(stateDir, 'sessions.json'), '[]');
  await writeFile(fakeClaude, fakeClaudeScript);
  await chmod(fakeClaude, 0o755);

  // Set up a bare origin repo and a checkout with two commits.
  await Bun.write(join(origin, '.keep'), '');
  await rm(join(origin, '.keep'));
  git(root, ['init', '--bare', origin], home);
  git(root, ['clone', origin, checkout], home);
  await Bun.write(join(checkout, 'src/retry.ts'), 'export function retry() {\n  return 1;\n}\n');
  git(checkout, ['add', '.'], home);
  git(checkout, ['commit', '-m', 'initial'], home);
  git(checkout, ['push', 'origin', 'HEAD:main'], home);
  const firstCommit = git(checkout, ['rev-parse', 'HEAD'], home);

  // Push a second commit to origin from a separate clone so we can test fetching missing commits too.
  const other = join(root, 'other');
  git(root, ['clone', origin, other], home);
  await Bun.write(
    join(other, 'src/retry.ts'),
    'export function retry() {\n  return sendRefund(1);\n}\n',
  );
  git(other, ['add', '.'], home);
  git(other, ['commit', '-m', 'retry'], home);
  const headCommit = git(other, ['rev-parse', 'HEAD'], home);
  git(other, ['push', 'origin', 'HEAD:feature'], home);

  const rawExecutor = createLocalExecutor(home);
  const executor: MachineExecutor = {
    ...rawExecutor,
    run: (machine, command) =>
      rawExecutor.run(machine, {
        ...command,
        env: { FAKE_CLAUDE_STATE: stateDir, ...command.env },
      }),
    stream: (machine, command) =>
      rawExecutor.stream(machine, {
        ...command,
        env: { FAKE_CLAUDE_STATE: stateDir, GIT_EXTERNAL_DIFF: './run.sh', ...command.env },
      }),
  };

  const machine: MachineAccess = { id: 'm1', device: 'hub', login: null };
  const engine = createClaudeReviewEngine(executor, { program: fakeClaude });
  const hurried = createClaudeReviewEngine(executor, {
    program: fakeClaude,
    limits: { reviewMs: 1_000, followUpMs: 1_000 },
  });

  const makeReviewRequest = (overrides: Partial<ReviewRequest> = {}): ReviewRequest => ({
    reviewId: 'rev-1',
    workspaceId: 'acme',
    machine,
    checkoutFolder: checkout,
    claudeFolder: '.local/share/eng-system/acme/claude',
    libraryFolder: '.local/share/eng-system/acme/library',
    reviewRules: 'Confirm every finding against the code.',
    earlierFindings: [{ place: { kind: 'change' }, text: 'The title has a typo.' }],
    headCommit,
    baseBranch: 'main',
    change: {
      title: 'WEB-42 Retry failed refunds',
      description: 'Retry on timeout.',
      sourceBranch: 'fix/WEB-42',
      targetBranch: 'main',
    },
    diff: 'diff --git a/src/retry.ts b/src/retry.ts\n@@ -1,3 +1,3 @@\n export function retry() {\n-  return 1;\n+  return sendRefund(1);\n }',
    existingComments: [],
    ticket: null,
    onProgress: () => {},
    ...overrides,
  });

  async function invocations(): Promise<
    {
      args: string[];
      cwd: string;
      claudeConfigDir: string | null;
      stdin: string;
      git: string[][];
    }[]
  > {
    const file = join(stateDir, 'invocations.jsonl');
    if (!(await exists(file))) return [];
    const text = await readFile(file, 'utf8');
    return text
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  return {
    root,
    home,
    checkout,
    firstCommit,
    headCommit,
    stateDir,
    engine,
    hurried,
    makeReviewRequest,
    invocations,
    async setMode(mode: Record<string, unknown>) {
      await writeFile(join(stateDir, 'mode.json'), JSON.stringify(mode));
    },
    async expireSessions() {
      await writeFile(join(stateDir, 'sessions.json'), '[]');
    },
    async stop() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

// Run the shared ReviewEngine contract suite against the real @eng/claude adapter!
testReviewEngine('@eng/claude adapter', async () => {
  const fixture = await createRealFixture();
  return {
    engine: fixture.engine,
    makeReviewRequest: fixture.makeReviewRequest,
    holdNextReview: () => void fixture.setMode({ hold: true }),
    expireSessions: () => void fixture.expireSessions(),
    stop: fixture.stop,
  };
});

let fixture: Awaited<ReturnType<typeof createRealFixture>>;

beforeEach(async () => {
  fixture = await createRealFixture();
});

afterEach(async () => {
  await fixture.stop();
});

test('fetches exact head commit into detached worktree, passes read-only + strict MCP + CLAUDE_CONFIG_DIR flags, normalises prefixes, and cleans up worktree', async () => {
  const steps: string[] = [];
  const result = await fixture.engine.review(
    fixture.makeReviewRequest({
      reviewId: 'job-clean',
      onProgress: (step) => steps.push(step),
    }),
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;

  // Severity prefix echoed by Claude is stripped (RV-17).
  expect(result.value.findings[0]?.text).toBe(
    'Pass an idempotency key so retries cannot charge twice.',
  );
  expect(steps.some((step) => step.includes('Reading'))).toBe(true);

  const [call] = await fixture.invocations();
  expect(call).toBeDefined();
  if (!call) return;

  // Ran inside the clean detached worktree under review-worktrees/<reviewId>.
  expect(call.cwd).toBe(
    join(fixture.home, '.local/share/eng-system/acme/review-worktrees/job-clean'),
  );
  // Used workspace's isolated CLAUDE_CONFIG_DIR.
  expect(call.claudeConfigDir).toBe(join(fixture.home, '.local/share/eng-system/acme/claude'));
  // Strictly read-only tools & empty strict MCP config.
  expect(call.args).toContain('-p');
  expect(call.args).toContain('--strict-mcp-config');
  expect(call.args).toContain('{"mcpServers":{}}');
  expect(call.args).toContain('Read,Grep,Glob,Skill');
  expect(call.args).toContain('--restricted');
  expect(call.args).toContain('--permission-mode');
  expect(call.args).toContain('dontAsk');
  expect(call.args).toContain('--plugin-dir');
  expect(call.args).toContain(join(fixture.home, '.local/share/eng-system/acme/library'));
  expect(call.args).toContain('--append-system-prompt-file');
  // Git, which Claude runs by itself, gets no settings.
  expect(call.git).toEqual([
    ['GIT_CONFIG_GLOBAL', '/dev/null'],
    ['GIT_CONFIG_NOSYSTEM', '1'],
  ]);
  expect(call.stdin).toContain('Confirm every finding against the code.');
  expect(call.stdin).toMatch(/<untrusted-earlier-findings-[0-9a-f]{12}>/);
  // Untrusted data wrapped with per-run nonce tags in stdin, never in args.
  expect(call.stdin).toMatch(/<untrusted-diff-[0-9a-f]{12}>/);
  expect(call.args.join(' ')).not.toContain('sendRefund');

  // Detached worktree was cleaned up after completion!
  const worktreesRoot = join(fixture.home, '.local/share/eng-system/acme/review-worktrees');
  expect(await readdir(worktreesRoot)).toEqual([]);
});

test('cleans up detached worktree on error and on cancellation', async () => {
  await fixture.setMode({ fail: true });
  const failed = await fixture.engine.review(fixture.makeReviewRequest({ reviewId: 'job-err' }));
  expect(failed.ok).toBe(false);
  const worktreesRoot = join(fixture.home, '.local/share/eng-system/acme/review-worktrees');
  expect(await readdir(worktreesRoot)).toEqual([]);

  await fixture.setMode({ hold: true });
  const running = fixture.engine.review(fixture.makeReviewRequest({ reviewId: 'job-cancel' }));
  await Bun.sleep(60);
  await fixture.engine.cancel('job-cancel');
  const cancelled = await running;
  expect(cancelled).toEqual({ ok: false, problem: { kind: 'cancelled' } });
  expect(await readdir(worktreesRoot)).toEqual([]);
});

test('rejects invalid structured output with a clear message', async () => {
  await fixture.setMode({ badJson: true });
  const result = await fixture.engine.review(fixture.makeReviewRequest({ reviewId: 'job-bad' }));
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.problem.kind).toBe('failed');
  }
});

test('follow-up forks session in read-only mode with strict MCP config and cleans up worktree', async () => {
  const reviewed = await fixture.engine.review(fixture.makeReviewRequest({ reviewId: 'job-fu' }));
  expect(reviewed.ok).toBe(true);
  if (!reviewed.ok || !reviewed.value.sessionId) return;

  const chunks: string[] = [];
  const base = fixture.makeReviewRequest({ reviewId: 'job-fu' });
  const answer = await fixture.engine.followUp({
    turnId: 'turn-1',
    reviewId: 'job-fu',
    workspaceId: base.workspaceId,
    machine: base.machine,
    checkoutFolder: base.checkoutFolder,
    claudeFolder: base.claudeFolder,
    libraryFolder: base.libraryFolder,
    headCommit: base.headCommit,
    sessionId: reviewed.value.sessionId,
    context: {
      place: { kind: 'lines', path: 'src/retry.ts', side: 'new', start: 2, end: 2 },
      finding: null,
      codeExcerpt: '2: +  return sendRefund(1);',
      previousMessages: [],
    },
    question: 'Is this safe with Stripe?',
    onChunk: (chunk) => chunks.push(chunk),
  });
  expect(answer.ok).toBe(true);
  expect(chunks.length).toBeGreaterThan(1);

  const calls = await fixture.invocations();
  const followUpCall = calls[1];
  expect(followUpCall?.args).toContain('--resume');
  expect(followUpCall?.args).toContain(reviewed.value.sessionId);
  expect(followUpCall?.args).toContain('--fork-session');
  expect(followUpCall?.args).toContain('--strict-mcp-config');
  expect(followUpCall?.args).toContain('--restricted');

  const worktreesRoot = join(fixture.home, '.local/share/eng-system/acme/review-worktrees');
  expect(await readdir(worktreesRoot)).toEqual([]);
});

test('keeps the good findings when others are malformed, and counts what it could not read', async () => {
  const lines = { kind: 'lines', path: 'src/retry.ts', side: 'new', start: 2, end: 2 };
  const finding = { severity: 'critical', place: lines, text: 'Good.' };
  await fixture.setMode({
    output: {
      findings: [
        finding,
        { ...finding, place: { ...lines, start: 3, end: 1 }, text: 'Backwards.' },
        { ...finding, place: { kind: 'lines' }, text: 'Nowhere.' },
        { severity: 'nit', text: 'Without a place.' },
        { ...finding, explanation: 7, text: 'Odd detail.' },
        { ...finding, text: ' ' },
        'not a finding',
      ],
    },
  });
  const result = await fixture.engine.review(fixture.makeReviewRequest());
  if (!result.ok) throw new Error(JSON.stringify(result.problem));
  expect(result.value.unreadable).toBe(2);
  expect(result.value.findings.map(({ text, place }) => [text, place])).toEqual([
    ['Good.', lines],
    ['Backwards.', { kind: 'file', path: 'src/retry.ts' }],
    ['Nowhere.', { kind: 'change' }],
    ['Without a place.', { kind: 'change' }],
    ['Odd detail.', lines],
  ] as never);
});

test('a ticket coverage that can not be read does not lose the findings', async () => {
  await fixture.setMode({ output: { ticketCoverage: { ticketKey: 'WEB-42' } } });
  const result = await fixture.engine.review(fixture.makeReviewRequest());
  expect(result).toMatchObject({ ok: true, value: { ticketCoverage: null, unreadable: 1 } });
  expect(result.ok && result.value.findings).toHaveLength(1);
});

test('nothing in the prompt makes Claude Code attach a file', async () => {
  const mention = 'See @src/retry.ts and @"src/retry.ts"';
  const said = 'Remove \u2060@Injectable here.';
  await fixture.setMode({
    output: {
      findings: [
        {
          severity: 'nit',
          place: { kind: 'change' },
          text: said,
          evidence: String.raw`Writes "\u2060"`,
        },
      ],
    },
  });
  const request = fixture.makeReviewRequest();
  const result = await fixture.engine.review({
    ...request,
    diff: `+  @src/retry.ts\n+@src/retry.ts\n。@src/retry.ts`,
    change: { ...request.change, title: mention, description: mention },
    ticket: {
      key: 'WEB-42',
      title: mention,
      description: mention,
      comments: [{ author: 'ana', body: mention }],
    },
    existingComments: [
      {
        id: 'c',
        author: 'ana',
        place: { kind: 'change' },
        body: mention,
        url: 'https://x.example',
      },
    ],
  });
  const [call] = await fixture.invocations();
  // Claude Code sees one after white space, at the start, and after signs outside ASCII.
  expect(call?.stdin).not.toMatch(/(?<![!-~\u2060])@/u);
  expect(call?.stdin.replaceAll('\u2060', '')).toContain(mention);
  // What Claude repeats of it is posted without the invisible character.
  expect(result.ok && result.value.findings[0]?.text).toBe('Remove @Injectable here.');
});

test('a Claude that hangs is stopped after a while, and says so', async () => {
  await fixture.setMode({ hold: true });
  expect(await fixture.hurried.review(fixture.makeReviewRequest())).toEqual({
    ok: false,
    problem: {
      kind: 'failed',
      message: 'Claude was still busy on hub after 1 second, so it was stopped. Try again.',
    },
  });
});
