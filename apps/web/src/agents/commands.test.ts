import { expect, test } from 'bun:test';
import type { AgentCommand } from '@eng/contracts';
import { findCommands } from './commands';

test('commands are found by name first, then by what they do', () => {
  const command = (name: string, does: string): AgentCommand => ({
    ...{ command: name, does, from: 'tool' },
  });
  const all = [
    command('/compact', 'Shorten the conversation'),
    command('/export', 'Save the conversation'),
    command('$release', 'Make a release'),
    command('/context', 'Show what fills its memory'),
  ];
  const names = (typed: string) => findCommands(all, typed).map((each) => each.command);
  expect(names('/co')).toEqual(['/compact', '/context']);
  expect(names('conv')).toEqual(['/compact', '/export']);
  expect(names('$rel')).toEqual(['$release']);
  expect(names('/')).toHaveLength(4);
  expect(names('/zzz')).toEqual([]);
});
