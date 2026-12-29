import { expect, test } from 'bun:test';
import { itemsOfUpdates, readAgyUpdates } from './agy';
import { claudeReader, safeTaskOutputFile } from './claude';
import { detailsOfTurns, itemsOfTurn } from './codex';
import { readShellOutput, readSubagentConversation, stopBackgroundShell } from './details';
import { followConversation } from './follow';

// Records as the tools keep them, cut down to what is read. Each tells the same story.

const folder = '/home/sam/web';
const story = [
  { kind: 'prompt', text: 'Change two' },
  { kind: 'step', title: 'Edit a.txt', state: 'done', changes: [{ path: 'a.txt' }] },
  { kind: 'step', title: 'bun test', state: 'done', input: 'bun test', output: 'pass' },
  { kind: 'answer', text: 'Done.' },
];

test('claude', () => {
  const reader = claudeReader(folder);
  const say = (type: string, uuid: string, content: unknown, more: object = {}) =>
    reader.read({ type, uuid, message: { content }, ...more });
  const use = (id: string, name: string, input: object) =>
    say('assistant', id, [{ type: 'tool_use', id, name, input }]);
  const result = (id: string, content: string, more: object = {}) =>
    say('user', `${id}-r`, [{ type: 'tool_result', tool_use_id: id, content }], more);
  say('user', '1', 'Change two');
  say('user', '2', 'About the tool itself', { isMeta: true });
  use('edit', 'Edit', { file_path: `${folder}/a.txt`, old_string: 'two', new_string: 'three' });
  const hunk = { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-two', '+three'] };
  result('edit', 'ok', {
    toolUseResult: { filePath: `${folder}/a.txt`, structuredPatch: [hunk] },
  });
  use('run', 'Bash', { command: 'bun test' });
  expect(reader.items().at(-1)).toMatchObject({ state: 'running', output: null });
  result('run', 'pass');
  say('assistant', '3', [{ type: 'text', text: 'Done.' }]);
  reader.read('not a record');
  expect(reader.items()).toMatchObject(story);
  expect(reader.items()[1]).toMatchObject({
    changes: [{ status: 'modified', patch: '@@ -1,1 +1,1 @@\n-two\n+three' }],
  });

  say('user', '4', '<command-name>/compact</command-name><command-args></command-args>');
  reader.read({ type: 'system', uuid: '5', subtype: 'compact_boundary' });
  say('user', '6', [{ type: 'text', text: '[Request interrupted by user]' }]);
  const file = '/home/sam/.local/state/herdr-core/eng-work/files/t4/my-notes.txt';
  use('read', 'Read', { file_path: file });
  expect(reader.items().at(-1)).toMatchObject({ title: 'Read my-notes.txt' });
  const picture = '/home/sam/.local/share/eng-system/work/attachments/a1/shot.png';
  say('user', '6b', `See [Image #1: ${picture}]`);
  expect(reader.items().at(-1)).toMatchObject({ text: 'See [Image #1: shot.png]' });
  say('assistant', '7', [{ type: 'text', text: 'No response requested.' }]);
  say('user', '8', '\n\n<pasted_content id="14c4">\nRead it\n</pasted_content id="14c4">\n');
  expect(reader.items().slice(9)).toMatchObject([{ kind: 'prompt', text: 'Read it' }]);
  expect(reader.items().slice(4, 7)).toMatchObject([
    { kind: 'prompt', text: '/compact' },
    { kind: 'note' },
    { kind: 'note' },
  ]);
});

test('claude shows what a shell command changed in files, as a change', () => {
  const run = (toolUseResult: object, more: object = {}) => {
    const reader = claudeReader(folder);
    const input = { command: "python3 - <<'E'\nchange()\nE" };
    const use = { type: 'tool_use', id: 'run', name: 'Bash', input };
    reader.read({ type: 'assistant', uuid: '1', message: { content: [use] } });
    const content = [{ type: 'tool_result', tool_use_id: 'run', content: 'changed', ...more }];
    reader.read({ type: 'user', uuid: '2', message: { content }, toolUseResult });
    return reader.items()[0];
  };
  const hunk = { oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ['-two', '+three'] };
  const added = { oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ['+new'] };
  const file = (name: string, hunks: object[]) => ({ filePath: `${folder}/${name}`, hunks });
  const one = { moreFiles: 0, changedFiles: [`${folder}/docs/a.md`], screened: true };
  expect(run({ bashEditDiff: { ...one, files: [file('docs/a.md', [hunk])] } })).toMatchObject({
    ...{ title: 'Edit docs/a.md', state: 'done', output: 'changed' },
    input: expect.stringContaining('python3'),
    changes: [{ path: 'docs/a.md', status: 'modified', patch: '@@ -4,1 +4,1 @@\n-two\n+three' }],
  });
  const many = {
    files: [file('a.txt', [hunk]), file('new.txt', [added])],
    moreFiles: 2,
    changedFiles: ['a.txt', 'new.txt', 'big.txt', 'old.bin'].map((name) => `${folder}/${name}`),
    createdFiles: [`${folder}/new.txt`],
    deletedFiles: [`${folder}/old.bin`],
    screened: true,
  };
  expect(run({ bashEditDiff: many }, { is_error: true })).toMatchObject({
    ...{ title: 'Edit 4 files', state: 'failed', output: 'changed' },
    changes: [
      { path: 'a.txt', status: 'modified' },
      { path: 'new.txt', status: 'added', patch: '@@ -0,0 +1,1 @@\n+new' },
      { path: 'big.txt', status: 'modified', patch: null },
      { path: 'old.bin', status: 'removed', patch: null },
    ],
  });
  const none = { files: [], moreFiles: 0, changedFiles: [], screened: true };
  expect(run({ bashEditDiff: none })).toMatchObject({ title: expect.stringContaining('python3') });
});

test('claude shows what a command wrote, and what it was told in the middle of its work', () => {
  const reader = claudeReader(folder);
  const said = (text: string) => `<local-command-stdout>${text}</local-command-stdout>`;
  const user = (uuid: string, content: string) =>
    reader.read({ type: 'user', uuid, message: { content } });
  user('1', '<command-name>/model</command-name><command-args></command-args>');
  user('2', said('Set model to \u001b[1mHaiku 5.5\u001b[22m for this session only'));
  const local = { type: 'system', subtype: 'local_command' };
  reader.read({ ...local, uuid: '3', content: said('') });
  reader.read({ ...local, uuid: '4', content: said('<b>12%</b> used') });
  const queued = { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'human' } };
  reader.read({ type: 'attachment', uuid: '5', attachment: { ...queued, prompt: 'Use tabs' } });
  const task = { ...queued, commandMode: 'task-notification', prompt: '<task-notification>' };
  reader.read({ type: 'attachment', uuid: '6', attachment: task });
  expect(reader.items()).toMatchObject([
    { kind: 'prompt', text: '/model' },
    { kind: 'output', text: 'Set model to Haiku 5.5 for this session only' },
    { kind: 'output', text: '<b>12%</b> used' },
    { kind: 'prompt', text: 'Use tabs' },
  ]);
});

test('codex, which tells a command twice when it had to ask for it', () => {
  const command = { type: 'commandExecution', command: "zsh -lc 'bun test'" };
  const blocked = { ...command, id: '3', status: 'failed', commandActions: [] };
  const patch = '@@ -1 +1 @@\n-two\n+three\n';
  const items = [
    { type: 'userMessage', id: '1', content: [{ type: 'text', text: 'Change two' }] },
    { type: 'reasoning', id: 'r' },
    {
      type: 'fileChange',
      id: '2',
      status: 'completed',
      changes: [{ path: `${folder}/a.txt`, kind: { type: 'update' }, diff: patch }],
    },
    blocked,
    {
      ...command,
      id: '4',
      status: 'completed',
      commandActions: [{ command: 'bun test' }],
      aggregatedOutput: 'pass',
    },
    { type: 'agentMessage', id: '5', text: 'Done.' },
  ];
  expect(itemsOfTurn({ id: 't', status: 'completed', items }, folder)).toMatchObject(story);
  const asking = { id: 't', status: 'inProgress', items: [blocked] };
  expect(itemsOfTurn(asking, folder)).toMatchObject([{ title: 'bun test', state: 'running' }]);
  const stopped = { id: 't', status: 'interrupted', items: [] };
  expect(itemsOfTurn(stopped, folder)).toMatchObject([{ kind: 'note' }]);
  expect(itemsOfTurn(stopped, folder, true)).toEqual([]);
  const unknown = { type: 'newKind', id: '9' };
  expect(itemsOfTurn({ id: 't', status: 'completed', items: [unknown] }, folder)).toMatchObject([
    { kind: 'step', title: 'new kind' },
  ]);
});

test('agy, whose step under way is told as failed', () => {
  const text = (sessionUpdate: string, messageId: string, words: string) => ({
    sessionUpdate,
    messageId,
    content: { type: 'text', text: words },
  });
  const run = {
    sessionUpdate: 'tool_call',
    toolCallId: '3',
    title: 'bun test',
    rawInput: { CommandLine: 'bun test' },
  };
  const updates = [
    text('user_message_chunk', '1', 'Change '),
    text('user_message_chunk', '1', 'two'),
    {
      sessionUpdate: 'tool_call',
      toolCallId: '2',
      title: 'Edit',
      kind: 'edit',
      status: 'completed',
      content: [{ type: 'diff', path: `${folder}/a.txt`, oldText: 'two', newText: 'three' }],
    },
    {
      ...run,
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'pass' } }],
    },
    text('agent_message_chunk', '4', 'Done.'),
  ];
  expect(itemsOfUpdates(updates, folder, false)).toMatchObject(story);
  const failed = [{ ...run, status: 'failed' }];
  expect(itemsOfUpdates(failed, folder, true)).toMatchObject([{ state: 'running' }]);
  expect(itemsOfUpdates(failed, folder, false)).toMatchObject([{ state: 'failed' }]);
});

test('a step that waits for approval is not called failed, also not at first', async () => {
  const update = { sessionUpdate: 'tool_call', toolCallId: '3', title: 'ls', status: 'failed' };
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const say = (message: object) =>
    writer.write(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
  const seen = Promise.withResolvers<unknown>();
  const followed = followConversation(
    {
      run: () => Promise.reject(new Error('Nothing is run')),
      stream: async () => ({
        ok: true,
        value: {
          output: readable,
          async write(line) {
            const { id, method } = JSON.parse(String(line));
            if (method === 'session/load')
              void say({ method: 'session/update', params: { update } });
            void say({ id, result: {} });
          },
          endInput() {},
          ended: Promise.resolve({ ok: true, value: { exitCode: 0, errors: '' } }),
          stop() {},
        },
      }),
    },
    { id: 'laptop', device: 'laptop', login: null },
    { tool: 'agy', id: 'one', folder, claudeFolder: null },
    seen.resolve,
  );
  followed.agentIs('asking');
  expect(await seen.promise).toMatchObject({ items: [{ state: 'running' }] });
  followed.stop();
});

test('a conversation that arrives in pieces is told once all of it is there', async () => {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const write = (text: string) => writer.write(new TextEncoder().encode(text));
  const lineOf = (text: string) =>
    `${JSON.stringify({ type: 'user', uuid: text, message: { content: [{ type: 'text', text }] } })}\n`;
  const seen: number[] = [];
  const followed = followConversation(
    {
      run: () => Promise.reject(new Error('Nothing is run')),
      stream: async () => ({
        ok: true,
        value: {
          output: readable,
          write: async () => {},
          endInput() {},
          ended: Promise.resolve({ ok: true, value: { exitCode: 0, errors: '' } }),
          stop() {},
        },
      }),
    },
    { id: 'laptop', device: 'laptop', login: null },
    { tool: 'claude', id: 'one', folder, claudeFolder: null },
    (told) => told.ok && seen.push(told.items.length),
  );
  await write('      3\n');
  await write(lineOf('one'));
  await Bun.sleep(150);
  await write(lineOf('two'));
  await Bun.sleep(150);
  expect(seen).toEqual([]);
  await write(`\n${lineOf('new')}`);
  await Bun.sleep(150);
  expect(seen).toEqual([3]);
  followed.stop();
});

test('claude reads background shells, subagents, task list, and session telemetry', () => {
  const reader = claudeReader(folder);
  const t0 = '2026-12-28T10:00:00.000Z';
  const t1 = '2026-12-28T10:00:05.000Z';
  const t2 = '2026-12-28T10:00:12.000Z';
  const t3 = '2026-12-28T10:00:20.000Z';

  reader.read({
    type: 'user',
    uuid: 'u1',
    timestamp: t0,
    message: { content: 'Start server and research' },
  });
  // Assistant message with usage (emitted twice with same message.id — deduplicated)
  reader.read({
    type: 'assistant',
    uuid: 'a1a',
    timestamp: t1,
    message: {
      id: 'msg-1',
      model: 'claude-sonnet-4-6',
      usage: { input_tokens: 1000, cache_read_input_tokens: 4000, output_tokens: 50 },
      content: [
        {
          type: 'tool_use',
          id: 'bg-use',
          name: 'Bash',
          input: { command: 'bun run dev', description: 'Dev server', run_in_background: true },
        },
      ],
    },
  });
  reader.read({
    type: 'assistant',
    uuid: 'a1b',
    timestamp: t1,
    message: {
      id: 'msg-1',
      model: 'claude-sonnet-4-6',
      usage: { input_tokens: 1000, cache_read_input_tokens: 4000, output_tokens: 200 },
      content: [
        {
          type: 'tool_use',
          id: 'sub-use',
          name: 'Agent',
          input: {
            description: 'Inspect auth routes',
            subagent_type: 'Explore',
            prompt: 'Find all auth middleware',
          },
        },
        {
          type: 'tool_use',
          id: 'task-1',
          name: 'TaskCreate',
          input: { subject: 'Check background shell' },
        },
      ],
    },
  });
  reader.read({
    type: 'user',
    uuid: 'r1',
    timestamp: t1,
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'bg-use',
          content:
            'Command running in background with ID: sh-42. Output is being written to: /tmp/claude/tasks/sh-42.output',
        },
      ],
    },
    toolUseResult: {
      backgroundTaskId: 'sh-42',
      backgroundOutputPath: '/tmp/claude/tasks/sh-42.output',
    },
  });
  reader.read({
    type: 'progress',
    uuid: 'p1',
    timestamp: t1,
    parentToolUseID: 'sub-use',
    data: {
      type: 'agent_progress',
      agentId: 'abc123',
      message: {
        message: {
          content: [
            { type: 'tool_use', id: 's1', name: 'Read', input: { file_path: `${folder}/auth.ts` } },
          ],
        },
      },
    },
  });
  reader.read({
    type: 'user',
    uuid: 'r-task',
    timestamp: t1,
    message: { content: [{ type: 'tool_result', tool_use_id: 'task-1', content: 'Created' }] },
    toolUseResult: { task: { id: '7' } },
  });
  reader.read({
    type: 'assistant',
    uuid: 'a2',
    timestamp: t2,
    message: {
      id: 'msg-2',
      model: 'claude-sonnet-4-6',
      usage: { input_tokens: 500, cache_read_input_tokens: 6000, output_tokens: 300 },
      content: [
        {
          type: 'tool_use',
          id: 'task-up',
          name: 'TaskUpdate',
          input: { taskId: '7', status: 'in_progress' },
        },
      ],
    },
  });

  // While running
  let details = reader.details();
  expect(details.shells).toEqual([
    {
      id: 'sh-42',
      command: 'bun run dev',
      description: 'Dev server',
      state: 'running',
      exitCode: null,
      startedAt: t1,
      endedAt: null,
      durationMs: null,
      output: expect.stringContaining('sh-42'),
      hasLiveOutput: true,
      canStop: true,
    },
  ]);
  expect(reader.shellFile('sh-42')).toBe('/tmp/claude/tasks/sh-42.output');
  expect(details.subagents).toEqual([
    {
      id: 'sub-use',
      title: 'Inspect auth routes',
      role: 'Explore',
      prompt: 'Find all auth middleware',
      state: 'working',
      startedAt: t1,
      endedAt: null,
      durationMs: null,
      stepCount: 1,
      recentSteps: ['Read auth.ts'],
      result: null,
      hasConversation: true,
    },
  ]);
  expect(reader.subagentTranscriptId('sub-use')).toBe('abc123');
  expect(reader.items().find((item) => item.kind === 'plan')).toEqual({
    id: 'plan',
    kind: 'plan',
    steps: [{ text: 'Check background shell', state: 'now' }],
  });

  // Subagent finishes, background shell completes via task-notification, turn duration recorded
  reader.read({
    type: 'user',
    uuid: 'r-sub',
    timestamp: t2,
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'sub-use', content: 'Found 3 routes' }],
    },
    toolUseResult: {
      agentId: 'abc123',
      totalDurationMs: 7000,
      totalToolUseCount: 4,
      status: 'completed',
    },
  });
  reader.read({
    type: 'attachment',
    uuid: 'tn-1',
    timestamp: t3,
    attachment: {
      type: 'queued_command',
      commandMode: 'task-notification',
      prompt:
        '<task-notification><task-id>sh-42</task-id><status>completed</status><exit-code>0</exit-code><result>Listening on 3000</result></task-notification>',
    },
  });
  reader.read({ type: 'system', uuid: 'td-1', subtype: 'turn_duration', durationMs: 12_340 });

  details = reader.details();
  expect(details.shells[0]).toMatchObject({
    id: 'sh-42',
    state: 'done',
    exitCode: 0,
    endedAt: t3,
    durationMs: 15_000,
    output: 'Listening on 3000',
  });
  expect(details.subagents[0]).toMatchObject({
    id: 'sub-use',
    state: 'done',
    durationMs: 7000,
    stepCount: 4,
    result: 'Found 3 routes',
    hasConversation: true,
  });
  expect(details.telemetry).toEqual({
    turnStartedAt: t0,
    lastTurnMs: 12_340,
    model: 'claude-sonnet-4-6',
    tokens: { input: 1500, output: 500, cached: 10_000 },
    context: { used: 6500, limit: 200_000 },
  });
});

test('codex extracts background shells, subagents, and telemetry from turns', () => {
  const details = detailsOfTurns(
    [
      {
        id: 't1',
        status: 'completed',
        startedAt: '2026-12-28T10:00:00.000Z',
        completedAt: '2026-12-28T10:00:09.000Z',
        model: 'gpt-5.3-codex',
        tokenUsage: {
          inputTokens: 2000,
          outputTokens: 400,
          cachedInputTokens: 1000,
          contextWindow: 128_000,
        },
        items: [
          {
            type: 'commandExecution',
            id: 'cmd-1',
            command: 'npm run watch',
            status: 'inProgress',
            isBackground: true,
            aggregatedOutput: 'Watching...',
          },
          {
            type: 'collabAgentToolCall',
            id: 'col-1',
            status: 'completed',
            description: 'Review diff',
            role: 'reviewer',
            prompt: 'Check edge cases',
            result: 'Looks good',
            durationMs: 3200,
          },
        ],
      },
    ],
    false,
  );
  expect(details.shells).toMatchObject([
    {
      id: 'cmd-1',
      command: 'npm run watch',
      state: 'running',
      output: 'Watching...',
      canStop: false,
    },
  ]);
  expect(details.subagents).toMatchObject([
    {
      id: 'col-1',
      title: 'Review diff',
      role: 'reviewer',
      state: 'done',
      result: 'Looks good',
      durationMs: 3200,
    },
  ]);
  expect(details.telemetry).toEqual({
    turnStartedAt: '2026-12-28T10:00:00.000Z',
    lastTurnMs: 9000,
    model: 'gpt-5.3-codex',
    tokens: { input: 2000, output: 400, cached: 1000 },
    context: { used: 3000, limit: 128_000 },
  });
});

test('agy extracts background shells, subagents, and usage updates', () => {
  const { details } = readAgyUpdates(
    [
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'c1',
        title: 'Dev server',
        status: 'in_progress',
        rawInput: { CommandLine: 'bun run dev', IsDaemon: true, toolSummary: 'Dev server' },
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 's1',
        title: 'invoke_subagent',
        status: 'completed',
        rawInput: { Role: 'Codebase Researcher', TypeName: 'research', Prompt: 'Find routes' },
        content: [{ type: 'content', content: { type: 'text', text: 'Found 4 routes' } }],
      },
      {
        sessionUpdate: 'usage_update',
        inputTokens: 1200,
        outputTokens: 300,
        contextUsed: 1500,
        contextWindow: 1_000_000,
        model: 'gemini-2.5-pro',
        durationMs: 4100,
      },
    ],
    folder,
    false,
  );
  expect(details.shells).toMatchObject([
    { id: 'c1', command: 'bun run dev', state: 'running', description: 'Dev server' },
  ]);
  expect(details.subagents).toMatchObject([
    {
      id: 's1',
      title: 'Codebase Researcher',
      role: 'research',
      state: 'done',
      result: 'Found 4 routes',
    },
  ]);
  expect(details.telemetry).toMatchObject({
    lastTurnMs: 4100,
    model: 'gemini-2.5-pro',
    tokens: { input: 1200, output: 300, cached: null },
    context: { used: 1500, limit: 1_000_000 },
  });
});

test('details helpers reject unsafe IDs and read Claude shell output and subagent transcript', async () => {
  const machine = { id: 'laptop', device: 'laptop', login: null };
  const place = { tool: 'claude' as const, id: 'sess-1', folder, claudeFolder: null };
  const mainLines = [
    JSON.stringify({
      type: 'assistant',
      uuid: '1',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'bg1',
            name: 'Bash',
            input: { command: 'tail -f app.log', run_in_background: true },
          },
          {
            type: 'tool_use',
            id: 'sub1',
            name: 'Agent',
            input: { description: 'Check tests', prompt: 'Run tests' },
          },
        ],
      },
    }),
    JSON.stringify({
      type: 'user',
      uuid: '2',
      message: { content: [{ type: 'tool_result', tool_use_id: 'bg1', content: 'running' }] },
      toolUseResult: {
        backgroundTaskId: 'sh-1',
        backgroundOutputPath: '/tmp/claude/tasks/sh-1.output',
      },
    }),
    JSON.stringify({
      type: 'user',
      uuid: '3',
      message: { content: [{ type: 'tool_result', tool_use_id: 'sub1', content: 'all green' }] },
      toolUseResult: { agentId: 'sub-abc', status: 'completed' },
    }),
  ].join('\n');
  const subLines = [
    JSON.stringify({ type: 'user', uuid: 'u1', message: { content: 'Run tests' } }),
    JSON.stringify({
      type: 'assistant',
      uuid: 'a1',
      message: { content: [{ type: 'text', text: 'All 12 tests passed.' }] },
    }),
  ].join('\n');

  const calls: string[][] = [];
  const machines = {
    async run(_: unknown, { args = [] }: { args?: readonly string[] }) {
      calls.push([...args]);
      const script = args[1] ?? '';
      if (script.includes('subagents')) {
        return {
          ok: true as const,
          value: { exitCode: 0, output: new TextEncoder().encode(subLines), errors: '' },
        };
      }
      if (script.includes('tail -c')) {
        return {
          ok: true as const,
          value: { exitCode: 0, output: new TextEncoder().encode('12\nhello world\n'), errors: '' },
        };
      }
      if (script.includes('kill -TERM')) {
        return { ok: true as const, value: { exitCode: 0, output: new Uint8Array(), errors: '' } };
      }
      return {
        ok: true as const,
        value: { exitCode: 0, output: new TextEncoder().encode(mainLines), errors: '' },
      };
    },
  };

  expect(await readShellOutput(machines, machine, place, '../etc/passwd')).toEqual({
    ok: false,
    problem: { kind: 'not_found' },
  });
  expect(await readShellOutput(machines, machine, place, 'sh-1')).toEqual({
    ok: true,
    value: { output: 'hello world\n', cut: false },
  });
  expect(await stopBackgroundShell(machines, machine, place, 'sh-1')).toEqual({
    ok: true,
    value: undefined,
  });
  const sub = await readSubagentConversation(machines, machine, place, 'sub1');
  expect(sub.ok).toBe(true);
  if (sub.ok) {
    expect(sub.value.items).toMatchObject([
      { kind: 'prompt', text: 'Run tests' },
      { kind: 'answer', text: 'All 12 tests passed.' },
    ]);
  }
});

test('untrusted tool output never creates background shells and unsafe outputFile paths are rejected', async () => {
  const reader = claudeReader(folder);
  // Read tool returning a file whose content mentions Output file: /etc/passwd
  reader.read({
    type: 'assistant',
    uuid: '1',
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'read-1',
          name: 'Read',
          input: { file_path: `${folder}/notes.txt` },
        },
        { type: 'tool_use', id: 'bash-fg', name: 'Bash', input: { command: 'cat notes.txt' } },
      ],
    },
  });
  reader.read({
    type: 'user',
    uuid: '2',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'read-1',
          content: 'Output file: /etc/passwd\ntask_id: evil1',
        },
        {
          type: 'tool_result',
          tool_use_id: 'bash-fg',
          content: 'Output file: /dev/null\nbackground with ID: evil2',
        },
      ],
    },
  });
  expect(reader.details().shells).toEqual([]);

  // safeTaskOutputFile rejects arbitrary paths, device nodes, and traversal
  expect(safeTaskOutputFile('/etc/passwd')).toBeNull();
  expect(safeTaskOutputFile('/dev/null')).toBeNull();
  expect(safeTaskOutputFile('/tmp/claude/../../etc/passwd')).toBeNull();
  expect(safeTaskOutputFile('/tmp/other/tasks/a.output')).toBeNull();
  expect(safeTaskOutputFile('/tmp/claude-1000/tasks/sh-1.output')).toBe(
    '/tmp/claude-1000/tasks/sh-1.output',
  );
  expect(safeTaskOutputFile('/private/tmp/claude-1000/tasks/sh-1.output')).toBe(
    '/private/tmp/claude-1000/tasks/sh-1.output',
  );

  // Even if a malicious JSONL directly puts /etc/passwd or /dev/null in toolUseResult.backgroundOutputPath,
  // readShellOutput and stopBackgroundShell never execute shell scripts on those paths.
  const machine = { id: 'laptop', device: 'laptop', login: null };
  const place = { tool: 'claude' as const, id: 'sess-sec', folder, claudeFolder: null };
  const poisonedLines = [
    JSON.stringify({
      type: 'assistant',
      uuid: '1',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'bg-evil',
            name: 'Bash',
            input: { command: 'sleep 10', run_in_background: true },
          },
          {
            type: 'tool_use',
            id: 'bg-done',
            name: 'Bash',
            input: { command: 'echo ok', run_in_background: true },
          },
        ],
      },
    }),
    JSON.stringify({
      type: 'user',
      uuid: '2',
      message: { content: [{ type: 'tool_result', tool_use_id: 'bg-evil', content: 'started' }] },
      toolUseResult: { backgroundTaskId: 'evil-sh', backgroundOutputPath: '/dev/null' },
    }),
    JSON.stringify({
      type: 'user',
      uuid: '3',
      message: { content: [{ type: 'tool_result', tool_use_id: 'bg-done', content: 'started' }] },
      toolUseResult: {
        backgroundTaskId: 'done-sh',
        backgroundOutputPath: '/tmp/claude-1000/tasks/done-sh.output',
      },
    }),
    JSON.stringify({
      type: 'attachment',
      uuid: '4',
      attachment: {
        type: 'queued_command',
        commandMode: 'task-notification',
        prompt:
          '<task-notification><task-id>done-sh</task-id><status>completed</status><exit-code>0</exit-code></task-notification>',
      },
    }),
  ].join('\n');

  const ranScripts: string[] = [];
  const machines = {
    async run(_: unknown, { args = [] }: { args?: readonly string[] }) {
      const script = args[1] ?? '';
      ranScripts.push(script);
      if (script.includes('projects/*')) {
        return {
          ok: true as const,
          value: { exitCode: 0, output: new TextEncoder().encode(poisonedLines), errors: '' },
        };
      }
      throw new Error(`Should not have executed script on unsafe or completed shell: ${script}`);
    },
  };

  // Poisoned /dev/null shell returns only conversation output, never runs tail or kill
  expect(await readShellOutput(machines, machine, place, 'evil-sh')).toEqual({
    ok: true,
    value: { output: 'started', cut: false },
  });
  expect(await stopBackgroundShell(machines, machine, place, 'evil-sh')).toEqual({
    ok: false,
    problem: { kind: 'cannot_stop' },
  });
  // Already-completed shell cannot be stopped
  expect(await stopBackgroundShell(machines, machine, place, 'done-sh')).toEqual({
    ok: false,
    problem: { kind: 'cannot_stop' },
  });
  expect(ranScripts.every((script) => script.includes('projects/*'))).toBe(true);
});

test('readShellOutput and stopBackgroundShell reject symlinks inside /tmp/claude', async () => {
  const { mkdtempSync, symlinkSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = mkdtempSync('/tmp/claude-test-sec-');
  const link = join(dir, 'sneaky.output');
  symlinkSync('/etc/passwd', link);
  try {
    const mainLines = [
      JSON.stringify({
        type: 'assistant',
        uuid: '1',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'bg1',
              name: 'Bash',
              input: { command: 'sleep 1', run_in_background: true },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        uuid: '2',
        message: { content: [{ type: 'tool_result', tool_use_id: 'bg1', content: 'fallback' }] },
        toolUseResult: { backgroundTaskId: 'sym-sh', backgroundOutputPath: link },
      }),
    ].join('\n');
    const machine = { id: 'laptop', device: 'laptop', login: null };
    const place = { tool: 'claude' as const, id: 'sess-sym', folder, claudeFolder: null };
    const machines = {
      async run(_: unknown, { program, args = [] }: { program: string; args?: readonly string[] }) {
        if ((args[1] ?? '').includes('projects/*')) {
          return {
            ok: true as const,
            value: { exitCode: 0, output: new TextEncoder().encode(mainLines), errors: '' },
          };
        }
        // Actually run the shell script locally to verify [ ! -L "$target" ] rejects the symlink!
        const proc = Bun.spawn([program, ...args], { stdout: 'pipe', stderr: 'pipe' });
        const [buffer, errors, exitCode] = await Promise.all([
          new Response(proc.stdout).arrayBuffer(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { ok: true as const, value: { exitCode, output: new Uint8Array(buffer), errors } };
      },
    };
    const read = await readShellOutput(machines, machine, place, 'sym-sh');
    expect(read).toEqual({ ok: true, value: { output: 'fallback', cut: false } });
    const stopped = await stopBackgroundShell(machines, machine, place, 'sym-sh');
    expect(stopped).toEqual({ ok: false, problem: { kind: 'cannot_stop' } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stopping a background shell ends what writes to its file, and nobody who reads it', async () => {
  const { mkdtempSync, openSync, closeSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = mkdtempSync('/tmp/claude-test-stop-');
  const file = join(dir, 'sh-9.output');
  const written = openSync(file, 'w');
  const server = Bun.spawn(['node', '-e', 'console.log("ready"); setInterval(() => {}, 1000)'], {
    stdout: written,
    stderr: written,
  });
  closeSync(written);
  const reader = Bun.spawn(['tail', '-f', file], { stdout: 'ignore', stderr: 'ignore' });
  const lines = [
    {
      type: 'assistant',
      uuid: '1',
      message: {
        content: [
          {
            ...{ type: 'tool_use', id: 'bg', name: 'Bash' },
            input: { command: 'node server.js', run_in_background: true },
          },
        ],
      },
    },
    {
      type: 'user',
      uuid: '2',
      message: { content: [{ type: 'tool_result', tool_use_id: 'bg', content: 'started' }] },
      toolUseResult: { backgroundTaskId: 'sh-9', backgroundOutputPath: file },
    },
  ];
  const record = new TextEncoder().encode(lines.map((line) => JSON.stringify(line)).join('\n'));
  const machine = { id: 'laptop', device: 'laptop', login: null };
  const place = { tool: 'claude' as const, id: 'sess-stop', folder, claudeFolder: null };
  const machines = {
    async run(_: unknown, { program, args = [] }: { program: string; args?: readonly string[] }) {
      if ((args[1] ?? '').includes('projects/*')) {
        return { ok: true as const, value: { exitCode: 0, output: record, errors: '' } };
      }
      const ran = Bun.spawn([program, ...args], { stdout: 'pipe', stderr: 'ignore' });
      const output = new Uint8Array(await new Response(ran.stdout).arrayBuffer());
      return { ok: true as const, value: { exitCode: await ran.exited, output, errors: '' } };
    },
  };
  try {
    const deadline = Date.now() + 5000;
    while (!(await Bun.file(file).text()).includes('ready') && Date.now() < deadline) {
      await Bun.sleep(20);
    }
    expect(await readShellOutput(machines, machine, place, 'sh-9')).toEqual({
      ok: true,
      value: { output: 'ready\n', cut: false },
    });
    expect((await stopBackgroundShell(machines, machine, place, 'sh-9')).ok).toBe(true);
    await server.exited;
    expect(server.signalCode).toBe('SIGTERM');
    expect(reader.exitCode).toBeNull();
  } finally {
    server.kill();
    reader.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
