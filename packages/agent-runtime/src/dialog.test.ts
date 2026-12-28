import { expect, test } from 'bun:test';
import type { AgentTool } from '@eng/contracts';
import { readDialog } from './dialog';
import { drawnSince } from './input';
import { readOnScreen } from './question';
import { readKept, readShownSettings } from './settings';

// Screens as the tools draw them, cut down.

const rule = '─'.repeat(60);
const edge = '▔'.repeat(60);

const claudeModels = `
❯ /model
${edge}
  Select model
  Your pick is the default for new sessions.

    1. Default (recommended)  Use the default model
    2. Opus                   For complex work
  ❯ 3. Sonnet ✔               Most efficient

  ◐ Medium effort (default) ←/→ to adjust

  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel
`;
const codexModes = `
  >_ OpenAI Codex (v0.180.0)
     /home/sam/web

• Hello.

  Update Model Permissions

› 1. Ask for approval (current)  Read and edit files, with approval required for
                                 edits outside
  2. Approve for me              Only ask for what is detected as unsafe
  3. Full Access                 Use with caution
  4. Read Only                   Read files

  enter select · esc back
`;
const agyModels = `
> Hello
${rule}
>
${rule}
Switch Model

  Search:
          ────────────────────
> Gemini Neon       (current)
  Gemini Carbon

  Effort  ◂      ◉──────────○      ▸
                low      medium

Keyboard: ↑/↓ Navigate  ←/→ Effort  enter Select  esc Go Back
${' '.repeat(60)}Gemini Neon · low
`;

const labels = (tool: AgentTool, screen: string) =>
  readDialog(tool, screen)?.options.map(({ label }) => label);

test('a list is read from each tool, with what counts now and what else can be pressed', () => {
  const claude = readDialog('claude', claudeModels);
  expect(claude).toMatchObject({ pointsAt: 2, takes: 's', leftOut: [] });
  // The page takes one for this session only, so what it says of new ones is not true.
  expect(claude?.text).toStartWith('Select model');
  expect(claude?.text).not.toContain('default for new sessions');
  expect(claude?.text).not.toContain('/model');
  expect(claude?.options).toEqual([
    { label: 'Default (recommended)', detail: 'Use the default model', isCurrent: false },
    { label: 'Opus', detail: 'For complex work', isCurrent: false },
    { label: 'Sonnet', detail: 'Most efficient', isCurrent: true },
  ]);
  expect(claude?.actions.map(({ label }) => label)).toEqual(['Close']);

  const collapsed = claudeModels.replace(/(Sonnet ✔.*)/, '$1\n    ▸  More models');
  const more = { label: 'More models', detail: null, isCurrent: false, opensMore: true } as const;
  expect(readDialog('claude', collapsed)?.options.slice(2)).toEqual([
    { label: 'Sonnet', detail: 'Most efficient', isCurrent: true },
    more,
  ]);
  const expanded = collapsed
    .replace('  ❯ 3.', '    3.')
    .replace('    ▸  More models', '  ❯ ▾  More models\n    4. Opus 5  An earlier one')
    .replace('· s to use this session only · enter to save', '· enter to collapse');
  const opened = readDialog('claude', expanded);
  expect(opened?.pointsAt).toBe(3);
  expect(opened?.options.slice(3)).toEqual([
    more,
    { label: 'Opus 5', detail: 'An earlier one', isCurrent: false },
  ]);
  expect(opened?.text).not.toContain('default for new sessions');

  const codex = readDialog('codex', codexModes);
  expect(codex).toMatchObject({ pointsAt: 0, takes: 'enter', leftOut: ['Full Access'] });
  expect(codex?.text).toBe('Update Model Permissions');
  expect(codex?.options[0]).toEqual({
    ...{ label: 'Ask for approval', isCurrent: true },
    detail: 'Read and edit files, with approval required for edits outside',
  });

  const agy = readDialog('agy', agyModels);
  expect(agy?.options.map(({ label }) => label)).toEqual(['Gemini Neon', 'Gemini Carbon']);
  expect(agy?.actions.map(({ label }) => label)).toEqual(['Less effort', 'More effort', 'Back']);
});

test('a choice that lets it do anything unasked is named, and can’t be chosen', () => {
  const shown = readOnScreen('codex', false, codexModes)?.shown;
  expect(shown?.leftOut).toEqual(['Full Access']);
  expect(shown?.options.map(({ key, label }) => [key, label])).toEqual([
    ['option-0', 'Ask for approval'],
    ['option-1', 'Approve for me'],
    ['option-3', 'Read Only'],
  ]);
});

test('questions without numbers are read, such as whether to trust a folder', () => {
  const claude = `
${rule}
 Do you trust the files in this folder?

 ❯ No, exit
   Yes, I trust this folder

 enter to confirm · esc to cancel
`;
  const asked = readOnScreen('claude', true, claude);
  expect(asked?.shown).toMatchObject({
    kind: 'question',
    text: 'Do you trust the files in this folder?',
    options: [{ label: 'No, exit' }, { label: 'Yes, I trust this folder' }],
  });

  // This one names no key that closes it.
  const agy = `
Accessing workspace:

/home/sam/web

Do you trust the contents of this project?

> Yes, I trust this folder
  No, exit

  ↑/↓ Navigate · enter Confirm
`;
  expect(readOnScreen('agy', true, agy)?.shown).toMatchObject({
    text: 'Accessing workspace:\n\n/home/sam/web\n\nDo you trust the contents of this project?',
    options: [{ label: 'Yes, I trust this folder' }, { label: 'No, exit' }],
  });
});

test('lists with a line below each choice are read as one choice each', () => {
  const rewind = `
${edge}
  Rewind

    Fix the tests
    No code changes

    Also the linter
    2 files changed

  ❯ (current)

  enter to continue · esc to cancel
`;
  expect(readDialog('claude', rewind)?.options).toEqual([
    { label: 'Fix the tests', detail: 'No code changes', isCurrent: false },
    { label: 'Also the linter', detail: '2 files changed', isCurrent: false },
    { label: '(current)', detail: null, isCurrent: true },
  ]);
});

test('what is only there to read can be moved through and closed, and nothing is ended by it', () => {
  const tasks = `
${rule}
>
${rule}
Tasks
  No background tasks.

Keyboard: ↑/↓ Navigate  enter View output  k Kill Task  x Remove Task From List
`;
  const shown = readDialog('agy', tasks);
  expect(shown?.text).toBe('Tasks\n  No background tasks.');
  expect(shown?.options).toEqual([]);
  expect(shown?.actions.map(({ key }) => key)).toEqual(['up', 'down', 'enter', 'esc']);
});

test('a conversation is no dialog, whatever is written in it', () => {
  const claude = [
    ...['● Press these keys:', '  ❯ 1. Yes', '    2. No', '  ↑/↓ to navigate · esc to cancel'],
    ...['', rule, '❯ ', rule, '  ⏸ manual mode on · ← 3 agents'],
  ].join('\n');
  expect(readDialog('claude', claude)).toBeNull();
  const codex = '› Hello\n\n• Hi\n\n› Ask Codex\n\n  GPT-6 Luna medium · ~/web\n  ? for shortcuts';
  expect(readDialog('codex', codex)).toBeNull();
  const working = '• Working (3s • esc to interrupt)\n\n› Ask Codex\n\n  GPT-6 Luna medium · ~/web';
  expect(readDialog('codex', working)).toBeNull();
  const agy = `> Hello\n${rule}\n>\n${rule}\nesc to cancel${' '.repeat(40)}auto · Gemini Neon`;
  expect(readDialog('agy', agy)).toBeNull();
  expect(labels('claude', '')).toBeUndefined();
});

test('mode and model are read from the screen, or from what the tool keeps', () => {
  const claude = `${rule}\n❯ \n${rule}\n  ⏵⏵ accept edits on (shift+tab to cycle)`;
  expect(readShownSettings('claude', claude).permissions).toBe('acceptEdits');
  const unlimited = claude.replace('accept edits', 'bypass permissions');
  expect(readShownSettings('claude', unlimited).permissions).toBe('anything');
  expect(readShownSettings('claude', claudeModels).permissions).toBeNull();
  const codex = '› Ask\n\n  GPT-6 Luna medium · ~/web\n  ? for shortcuts';
  expect(readShownSettings('codex', codex)).toEqual({
    ...{ permissions: null, model: 'GPT-6 Luna medium' },
  });
  const agy = (status: string) => `${rule}\n>\n${rule}\n? for shortcuts${' '.repeat(40)}${status}`;
  expect(readShownSettings('agy', agy('plan · Gemini Neon · high'))).toEqual({
    ...{ permissions: 'plan', model: 'Gemini Neon · high' },
  });
  expect(readShownSettings('agy', agy('Gemini Neon · high')).permissions).toBe('manual');

  expect(readKept('claude', '"message":{"model":"claude-haiku-5-5"').model).toBe(
    'claude-haiku-5-5',
  );
  const said =
    '<local-command-stdout>Set model to \\u001b[1mHaiku 5.5\\u001b[22m for this session only';
  expect(readKept('claude', said).model).toBe('Haiku 5.5');
  const turn = (sandbox: string, reviewer: string) =>
    JSON.stringify({
      payload: {
        ...{ approval_policy: 'on-request', approvals_reviewer: reviewer },
        sandbox_policy: { type: sandbox },
      },
    });
  expect(readKept('codex', turn('workspace-write', 'user')).permissions).toBe('acceptEdits');
  expect(readKept('codex', turn('workspace-write', 'auto_review')).permissions).toBe('auto');
  expect(readKept('codex', turn('danger-full-access', 'user')).permissions).toBe('anything');
  expect(readKept('codex', '')).toEqual({ permissions: null, model: null });
});

test('what a command only writes on the screen is told apart from what was there', () => {
  const box = [rule, '>', rule, '? for shortcuts'];
  const before = ['> Hello', '  Hi', ...box].join('\n');
  const after = ['> Hello', '  Hi', '> /rename x', '  ⎿  Named x', ...box].join('\n');
  expect(drawnSince('agy', before, after)).toBe('Named x');
  expect(drawnSince('agy', before, before)).toBeNull();
  const codex = (...more: string[]) =>
    ['› Hello', '• Hi', ...more, '', '› Ask', '  GPT'].join('\n');
  expect(drawnSince('codex', codex(), codex('', '• Current folder: ~/web'))).toBe(
    'Current folder: ~/web',
  );
});
