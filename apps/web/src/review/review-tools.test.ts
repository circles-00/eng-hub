import { expect, test } from 'bun:test';
import type { Machine, ReviewModel, ReviewSettings } from '@eng/contracts';
import {
  choiceForTool,
  cleanReviewSettings,
  effortsForModel,
  formatEffort,
  formatReviewerText,
  machineToolStatus,
  pickModelMachine,
  validateModelInput,
} from './review-tools';

function makeMachine(overrides: Partial<Machine> = {}): Machine {
  return {
    id: 'm1',
    device: 'laptop',
    system: 'linux',
    login: { user: 'sam', fingerprint: 'SHA256:abc' },
    online: true,
    folder: '~/.local/share/eng-system/ws',
    claudeFolder: '~/.local/share/eng-system/ws/claude',
    check: null,
    tools: null,
    library: null,
    ...overrides,
  };
}

test('validateModelInput accepts blank as tool default, accepts valid IDs, and rejects dash-prefixed or invalid names', () => {
  expect(validateModelInput('')).toEqual({ value: null });
  expect(validateModelInput('   ')).toEqual({ value: null });
  expect(validateModelInput('  claude-sonnet-4-6  ')).toEqual({ value: 'claude-sonnet-4-6' });
  expect(validateModelInput('gpt-5.3-codex')).toEqual({ value: 'gpt-5.3-codex' });
  expect(validateModelInput('--bad').error).toBe('This is not the name of a model.');
  expect(validateModelInput('bad model').error).toBe('This is not the name of a model.');
  expect(validateModelInput('a'.repeat(201)).error).toBe('This is too long to be a model.');
});

test('machineToolStatus distinguishes unchecked, ready, ready-with-warning, and unavailable tools', () => {
  const unchecked = makeMachine({ tools: null });
  expect(machineToolStatus(unchecked, 'claude')).toEqual({ kind: 'unchecked' });

  const checked = makeMachine({
    tools: {
      at: '2026-01-01T00:00:00.000Z',
      found: [
        {
          tool: 'claude',
          path: '/usr/bin/claude',
          version: '2.1.0',
          signedIn: false,
          canReview: true,
          problem: 'Claude Code is not signed in on laptop.',
        },
        {
          tool: 'codex',
          path: '/usr/bin/codex',
          version: '0.180.0',
          signedIn: true,
          canReview: true,
          problem: null,
        },
        {
          tool: 'agy',
          path: null,
          version: null,
          signedIn: null,
          canReview: false,
          problem: null,
        },
        {
          tool: 'gemini',
          path: '/usr/bin/gemini',
          version: '1.0.0',
          signedIn: true,
          canReview: false,
          problem: 'Gemini CLI cannot be sandboxed on laptop.',
        },
      ],
    },
  });

  expect(machineToolStatus(checked, 'codex')).toEqual({ kind: 'ready', warning: null });
  expect(machineToolStatus(checked, 'claude')).toEqual({
    kind: 'ready',
    warning: 'Claude Code is not signed in on laptop.',
  });
  expect(machineToolStatus(checked, 'agy')).toEqual({
    kind: 'unavailable',
    reason: 'Antigravity is not installed on laptop.',
  });
  expect(machineToolStatus(checked, 'gemini')).toEqual({
    kind: 'unavailable',
    reason: 'Gemini CLI cannot be sandboxed on laptop.',
  });
});

test('effortsForModel uses exact model efforts when matched and tool union for custom or default models', () => {
  const models: ReviewModel[] = [
    { id: 'fast', name: 'Fast', efforts: [] },
    { id: 'deep', name: 'Deep', efforts: ['low', 'medium', 'high'] },
    { id: 'deeper', name: 'Deeper', efforts: ['medium', 'high', 'xhigh'] },
  ];
  expect(effortsForModel(models, 'fast', false)).toEqual([]);
  expect(effortsForModel(models, 'deep', false)).toEqual(['low', 'medium', 'high']);
  expect(effortsForModel(models, null, false)).toEqual(['low', 'medium', 'high', 'xhigh']);
  expect(effortsForModel(models, 'my-custom-model', true)).toEqual([
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
});

test('pickModelMachine prefers an online machine where the tool can review', () => {
  const offline = makeMachine({ id: 'm-off', device: 'off', online: false });
  const withoutTool = makeMachine({
    id: 'm-no',
    device: 'no',
    online: true,
    tools: {
      at: '2026-01-01T00:00:00.000Z',
      found: [
        {
          tool: 'codex',
          path: null,
          version: null,
          signedIn: null,
          canReview: false,
          problem: null,
        },
      ],
    },
  });
  const withTool = makeMachine({
    id: 'm-yes',
    device: 'yes',
    online: true,
    tools: {
      at: '2026-01-01T00:00:00.000Z',
      found: [
        {
          tool: 'codex',
          path: '/usr/bin/codex',
          version: '0.180.0',
          signedIn: true,
          canReview: true,
          problem: null,
        },
      ],
    },
  });

  expect(pickModelMachine([offline, withoutTool, withTool], 'codex')?.id).toBe('m-yes');
  expect(pickModelMachine([offline], 'codex')?.id).toBe('m-off');
  expect(pickModelMachine([], 'codex')).toBeUndefined();
});

test('choiceForTool, cleanReviewSettings, formatEffort and formatReviewerText handle defaults cleanly', () => {
  const settings: ReviewSettings = {
    tool: 'codex',
    choices: {
      claude: { model: null, effort: null },
      codex: { model: 'gpt-5.3-codex', effort: 'xhigh' },
    },
  };
  expect(choiceForTool(settings, 'agy')).toEqual({ model: null, effort: null });
  expect(cleanReviewSettings(settings)).toEqual({
    tool: 'codex',
    choices: { codex: { model: 'gpt-5.3-codex', effort: 'xhigh' } },
  });
  expect(formatEffort('xhigh')).toBe('Extra high');
  expect(formatReviewerText({ tool: 'claude', model: null, effort: null })).toBe('Claude Code');
  expect(formatReviewerText({ tool: 'codex', model: 'gpt-5.3-codex', effort: 'high' })).toBe(
    'Codex · gpt-5.3-codex · high effort',
  );
});
