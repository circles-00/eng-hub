import { expect, test } from 'bun:test';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { readConfig } from './config';

test('listens on loopback and keeps its data in the project unless told otherwise', () => {
  expect(readConfig({})).toEqual({
    ok: true,
    config: {
      host: '127.0.0.1',
      port: 4400,
      publicOrigin: undefined,
      tls: undefined,
      dataFolder: resolve(import.meta.dir, '../../..', 'data'),
      keyFile: join(homedir(), '.config/eng-system/hub.key'),
      tailscale: 'tailscale',
      localNetworks: 'auto',
      sshPort: 22,
      inContainer: false,
      logLevel: 'info',
    },
  });
});

test('reads every setting', () => {
  expect(
    readConfig({
      HUB_HOST: '::1',
      HUB_PORT: '0',
      HUB_ORIGIN: 'https://hub.example.ts.net',
      HUB_TLS_CERT: '/srv/hub/tls.crt',
      HUB_TLS_KEY: '/srv/hub/tls.key',
      HUB_DATA_DIR: '/srv/hub/data',
      HUB_KEY_FILE: '/srv/hub/key',
      HUB_TAILSCALE: '/opt/tailscale',
      HUB_LOCAL_NETWORK: '192.168.1.0/24,10.0.5.0/24',
      HUB_SSH_PORT: '2222',
      HUB_IN_CONTAINER: 'yes',
      LOG_LEVEL: 'debug',
    }),
  ).toEqual({
    ok: true,
    config: {
      host: '::1',
      port: 0,
      publicOrigin: 'https://hub.example.ts.net',
      tls: { cert: '/srv/hub/tls.crt', key: '/srv/hub/tls.key' },
      dataFolder: '/srv/hub/data',
      keyFile: '/srv/hub/key',
      tailscale: '/opt/tailscale',
      localNetworks: ['192.168.1.0/24', '10.0.5.0/24'],
      sshPort: 2222,
      inContainer: true,
      logLevel: 'debug',
    },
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

test.each(['10.0.0.0/8', '10.0.0.0/16', '10.0.0.0/23,10.1.0.0/24', '0.0.0.0/0'])(
  'refuses to search %p, and says how much it can',
  (list) => {
    expect(readConfig({ HUB_LOCAL_NETWORK: list })).toEqual({
      ok: false,
      problems: [expect.stringMatching(/^HUB_LOCAL_NETWORK: .*at most 512 addresses/)],
    });
  },
);

test.each(['', 'on', '192.168.1.1', '192.168.1.0/24;x'])('refuses the local network %p', (list) => {
  expect(readConfig({ HUB_LOCAL_NETWORK: list }).ok).toBe(false);
});

test.each(['http://hub.example', 'https://hub.example/', 'https://hub.example/path', 'hub'])(
  'refuses %p as the public address',
  (origin) => {
    expect(readConfig({ HUB_ORIGIN: origin }).ok).toBe(false);
  },
);

test('the key is never kept with the data', () => {
  const result = readConfig({ HUB_DATA_DIR: '/srv/data', HUB_KEY_FILE: '/srv/data/deep/hub.key' });
  expect(result).toEqual({ ok: false, problems: [expect.stringContaining('HUB_KEY_FILE')] });
  expect(readConfig({ HUB_DATA_DIR: '/srv/data', HUB_KEY_FILE: '/srv/data-key' }).ok).toBe(true);
});

test.each([
  '127.0.0.1',
  '127.0.1.1',
  '::1',
  'localhost',
  '100.64.0.1',
  '100.100.50.2',
  '100.127.255.254',
  'fd7a:115c:a1e0::1',
])('allows loopback and Tailscale host %p', (host) => {
  expect(readConfig({ HUB_HOST: host }).ok).toBe(true);
});

test.each([
  '0.0.0.0',
  '::',
  '192.168.1.10',
  '10.0.0.1',
  '172.16.0.1',
  '100.63.255.255',
  '100.128.0.0',
  '8.8.8.8',
  'fe80::1',
])('refuses public, wildcard, or LAN host %p', (host) => {
  const result = readConfig({ HUB_HOST: host });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.problems[0]).toContain('HUB_HOST');
  }
});

test('refuses TLS cert without key or key without cert', () => {
  expect(readConfig({ HUB_TLS_CERT: '/srv/tls.crt' }).ok).toBe(false);
  expect(readConfig({ HUB_TLS_KEY: '/srv/tls.key' }).ok).toBe(false);
  expect(readConfig({ HUB_TLS_CERT: '/srv/tls.crt', HUB_TLS_KEY: '/srv/tls.key' }).ok).toBe(true);
});

test('accepts the default docker-compose environment including empty optional variables', () => {
  const result = readConfig({
    HUB_IN_CONTAINER: 'yes',
    HUB_HOST: '127.0.0.1',
    HUB_PORT: '4400',
    HUB_DATA_DIR: '/srv/eng-system/data',
    HUB_KEY_FILE: '/srv/eng-system/secrets/hub.key',
    HUB_ORIGIN: '',
    HUB_TLS_CERT: '',
    HUB_TLS_KEY: '',
    HUB_LOCAL_NETWORK: 'auto',
    LOG_LEVEL: 'info',
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.config.publicOrigin).toBeUndefined();
    expect(result.config.tls).toBeUndefined();
    expect(result.config.inContainer).toBe(true);
  }
});

test('listens on every network in development only', () => {
  expect(readConfig({ HUB_HOST: '0.0.0.0' }).ok).toBe(false);
  expect(readConfig({ HUB_HOST: '0.0.0.0', HUB_DEVELOPMENT: 'yes' }).ok).toBe(true);
  expect(readConfig({ HUB_HOST: '192.168.1.5', HUB_DEVELOPMENT: 'yes' }).ok).toBe(false);
});
