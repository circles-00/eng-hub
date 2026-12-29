import { expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MachineAccess } from '@eng/core';
import { writeFolder } from './folders';
import { createSsh } from './ssh';

const machine = (id: string, hostKey = 'ssh-ed25519 AAAA') => ({
  ...{ id, device: 'laptop', login: { user: 'sam', hostKey, fingerprint: 'SHA256:x' } },
});

test('the ID and host key of an imported machine write nothing but its own line', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'eng-names-'));
  try {
    const hosts = join(folder, 'a', 'b');
    const ssh = createSsh({ keyFile: 'key', folder: hosts, socketFolder: folder, port: 22 });
    for (const hostile of [
      ...['../../../escaped', '/tmp/escaped', '..', '', 'a b'].map((id) => machine(id)),
      machine('m1', 'ssh-ed25519 AAAA\n* ssh-ed25519 BBBB'),
    ]) {
      await expect(ssh.command(hostile, '192.168.1.20', ['true'])).rejects.toThrow('Not the ID');
    }
    expect(await readdir(folder)).toEqual([]);
    await ssh.command(machine('m1'), '192.168.1.20', ['true']);
    expect(await Bun.file(join(hosts, 'known-hosts', 'm1')).text()).toBe('m1 ssh-ed25519 AAAA\n');
  } finally {
    await rm(folder, { recursive: true });
  }
});

test('a hostile project ID or file of an imported skill reaches no machine', async () => {
  const run = () => {
    throw new Error('It ran on the machine');
  };
  const laptop: MachineAccess = machine('m1');
  const file = { path: 'rules.md', content: new Uint8Array() };
  for (const place of ['acme/library-../../../.ssh', 'acme/library-a/../../../..', 'acme//x']) {
    await expect(writeFolder({ run }, laptop, place, [file])).rejects.toThrow('Not a path');
  }
  for (const path of ['skills/a/../../../../.bashrc', '/etc/x', 'skills/../..']) {
    const files = [{ ...file, path }];
    await expect(writeFolder({ run }, laptop, 'acme/library', files)).rejects.toThrow('Not a path');
  }
});
