import { expect, test } from 'bun:test';
import { readConfig } from './config';

test('listens on loopback unless told otherwise', () => {
  expect(readConfig({})).toEqual({
    ok: true,
    config: { host: '127.0.0.1', port: 4400, logLevel: 'info' },
  });
});

test('reads every setting', () => {
  expect(readConfig({ HUB_HOST: '::1', HUB_PORT: '0', LOG_LEVEL: 'debug' })).toEqual({
    ok: true,
    config: { host: '::1', port: 0, logLevel: 'debug' },
  });
});

test.each(['', 'abc', '-1', '1.5', '65536', '0x10'])('refuses the port %p', (port) => {
  expect(readConfig({ HUB_PORT: port }).ok).toBe(false);
});

test('names every wrong setting without repeating its value', () => {
  const result = readConfig({ HUB_HOST: 'hunter2', HUB_PORT: 'hunter2' });
  if (result.ok) throw new Error('expected the configuration to be refused');
  expect(result.problems).toHaveLength(2);
  expect(result.problems[0]).toStartWith('HUB_HOST: ');
  expect(result.problems[1]).toStartWith('HUB_PORT: ');
  expect(result.problems.join()).not.toContain('hunter2');
});
