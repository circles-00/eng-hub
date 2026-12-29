import { expect, test } from 'bun:test';
import { itemsOfUpdates } from './agy';
import { claudeReader } from './claude';
import { itemsOfTurn } from './codex';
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
  say('assistant', '7', [{ type: 'text', text: 'No response requested.' }]);
  say('user', '8', '\n\n<pasted_content id="14c4">\nRead it\n</pasted_content id="14c4">\n');
  expect(reader.items().slice(8)).toMatchObject([{ kind: 'prompt', text: 'Read it' }]);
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
