import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MachineAccess, MachineExecutor, MachineResult, Machines } from '@eng/core';
import { type SshNetwork, startSshNetwork, testMachines } from '@eng/testing';
import { readFolder } from './folders';
import { openMachines } from './index';
import { createSurvey } from './survey';

// Against real SSH servers of its own, on this computer.

let network: SshNetwork;
let machines: Machines & { close(): void };
let folder: string;
let laptop: MachineAccess;
const own: MachineAccess = { id: 'own', device: 'hub', login: null };
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const open = (more = {}) => openOn(network, more);

const openOn = (network: SshNetwork, more = {}) =>
  openMachines({
    // A space and a percent sign mean something to SSH.
    keyFile: join(folder, 'keys %h', 'ssh key'),
    folder: join(folder, 'data %h'),
    home: network.home,
    tailscale: network.tailscale,
    sshPort: network.port,
    isOnHost: true,
    agents: {
      program: 'agent-runner',
      oldestVersion: '0.9.5',
      install: 'install-runner',
      update: 'update-runner',
    },
    ...more,
  });

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-machines-'));
  network = await startSshNetwork(['laptop', 'spare']);
  machines = await open();
  await runSetup(network.machine('laptop').home);
  laptop = await accessTo('laptop');
});

afterAll(async () => {
  machines.close();
  await network.stop();
  await rm(folder, { recursive: true, force: true });
});

testMachines(async () => {
  const network = await startSshNetwork(['laptop']);
  const machines = await openOn(network, {
    keyFile: join(network.folder, 'ssh-key'),
    folder: network.folder,
  });
  const laptop = network.machine('laptop');
  return {
    ...laptop,
    machines,
    letHubIn: () => runSetup(laptop.home, machines.setupScript),
    async stop() {
      machines.close();
      await network.stop();
    },
  };
});

async function runSetup(home: string, setupScript = machines.setupScript) {
  const setup = Bun.spawnSync(['sh', '-c', setupScript], {
    env: { HOME: home, PATH: process.env.PATH },
  });
  if (setup.exitCode !== 0) throw new Error(setup.stderr.toString());
  return setup.stdout.toString();
}

async function accessTo(device: string): Promise<MachineAccess> {
  const { hostKey } = must(await machines.directory.readIdentity(device));
  return { id: device, device, login: { user: network.machine(device).user, hostKey } };
}

function must<Value>(result: MachineResult<Value>): Value {
  if (!result.ok) throw new Error(`It failed: ${result.problem}`);
  return result.value;
}

const show = async (machine: MachineAccess, ...args: string[]) =>
  decode(
    must(await machines.executor.run(machine, { program: 'printf', args: ['%s|', ...args] }))
      .output,
  );

describe('discovery', () => {
  test('lists devices by name, without any address', async () => {
    const devices = must(await machines.directory.list());
    expect(devices.map(({ name, isHub }) => [name, isHub])).toEqual([
      ['hub', true],
      ['laptop', false],
      ['spare', false],
    ]);
    expect(JSON.stringify(devices)).not.toContain('127.0.0');
  });

  test('says so when Tailscale is missing, stopped, stuck or answers nonsense', async () => {
    const program = join(folder, 'other-tailscale');
    const answers = ['echo {"BackendState":"Stopped"}', 'echo nonsense', 'exit 1', 'sleep 60'];
    const missing = await open({ tailscale: join(folder, 'nothing-here') });
    expect(await missing.directory.list()).toEqual({ ok: false, problem: 'no_network' });
    missing.close();
    for (const answer of answers) {
      await writeFile(program, `#!/bin/sh\n${answer}\n`);
      await chmod(program, 0o700);
      const others = await open({ tailscale: program });
      expect(await others.directory.list()).toEqual({ ok: false, problem: 'no_network' });
      others.close();
    }
  }, 15_000);

  test('reads the fingerprint that the machine itself shows', async () => {
    const { fingerprint } = must(await machines.directory.readIdentity('laptop'));
    const shown = Bun.spawnSync(['ssh-keygen', '-lf', join(network.folder, 'laptop/host-key.pub')]);
    expect(shown.stdout.toString()).toContain(` ${fingerprint} `);
    expect(await machines.directory.readIdentity('nobody')).toEqual({
      ok: false,
      problem: 'unknown_device',
    });
  });
});

describe('the setup script', () => {
  test('adds one key, says what it changed, and changes nothing the second time', async () => {
    const home = await mkdtemp(join(folder, 'home-'));
    await mkdir(join(home, '.ssh'));
    const file = join(home, '.ssh/authorized_keys');
    await writeFile(file, 'ssh-ed25519 AAAAmine me@home');
    const first = await runSetup(home);
    expect(first).toContain('Added:');
    expect(first).toContain('User name:');
    const lines = (await readFile(file, 'utf8')).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('ssh-ed25519 AAAAmine me@home');
    expect(lines[1]).toStartWith('restrict,pty,port-forwarding ssh-ed25519 ');

    const before = await readFile(file, 'utf8');
    expect(await runSetup(home)).toContain('Unchanged:');
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(await readdir(home)).toEqual(['.ssh']);
  });

  test('makes private files on a machine that never used SSH', async () => {
    const home = await mkdtemp(join(folder, 'home-'));
    await runSetup(home);
    expect((await stat(join(home, '.ssh'))).mode & 0o777).toBe(0o700);
    expect((await stat(join(home, '.ssh/authorized_keys'))).mode & 0o777).toBe(0o600);
  });

  test('reports permission changes on authorized_keys only when permissions changed', async () => {
    const homeLoose = await mkdtemp(join(folder, 'home-'));
    await mkdir(join(homeLoose, '.ssh'), { mode: 0o700 });
    const looseFile = join(homeLoose, '.ssh/authorized_keys');
    await writeFile(looseFile, 'ssh-ed25519 AAAAmine me@home\n');
    await chmod(looseFile, 0o644);
    const looseOut = await runSetup(homeLoose);
    expect(looseOut).toContain('Added:');
    expect(looseOut).toContain('permissions');
    expect((await stat(looseFile)).mode & 0o777).toBe(0o600);

    const homeTight = await mkdtemp(join(folder, 'home-'));
    await mkdir(join(homeTight, '.ssh'), { mode: 0o700 });
    const tightFile = join(homeTight, '.ssh/authorized_keys');
    await writeFile(tightFile, 'ssh-ed25519 AAAAmine me@home\n');
    await chmod(tightFile, 0o600);
    const tightOut = await runSetup(homeTight);
    expect(tightOut).toContain('Added:');
    expect(tightOut).not.toContain('permissions');
  });

  test('adds the hub key when it is only present commented out', async () => {
    const home = await mkdtemp(join(folder, 'home-'));
    await mkdir(join(home, '.ssh'), { mode: 0o700 });
    const keyLine = /key='([^']+)'/.exec(machines.setupScript)?.[1];
    expect(keyLine).toBeTruthy();
    const file = join(home, '.ssh/authorized_keys');
    await writeFile(file, `# ${keyLine} eng-system-hub\n  # restrict,pty ${keyLine}\n`);
    await chmod(file, 0o600);

    const first = await runSetup(home);
    expect(first).toContain('Added:');
    expect(first).not.toContain('Unchanged:');
    const activeLines = (await readFile(file, 'utf8'))
      .split('\n')
      .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));
    expect(activeLines).toHaveLength(1);
    expect(activeLines[0]).toContain(keyLine ?? '');

    expect(await runSetup(home)).toContain('Unchanged:');
  });
});

describe.each(['over SSH', 'on the hub itself'])('running commands %s', (where) => {
  const machine = () => (where === 'over SSH' ? laptop : own);
  const home = () => (where === 'over SSH' ? network.machine('laptop').home : network.home);

  test('passes every argument on unchanged', async () => {
    const odd = [
      "it's",
      '$HOME `id` $(id)',
      'a\\b\\\\c',
      '"',
      'two\nlines',
      '',
      '-n',
      '; exit 3',
      '*',
      'ü',
    ];
    expect(await show(machine(), ...odd)).toBe(`${odd.join('|')}|`);
  });

  test('starts in the home folder, or in the one it is given, with its environment', async () => {
    await mkdir(join(home(), 'my work'), { recursive: true });
    const { run } = machines.executor;
    const where = must(await run(machine(), { program: 'pwd' }));
    expect(decode(where.output).trim()).toBe(home());
    const inside = must(
      await run(machine(), {
        program: 'sh',
        args: ['-c', 'pwd; echo "$COLOUR"'],
        folder: 'my work',
        env: { COLOUR: "it's $blue" },
      }),
    );
    expect(decode(inside.output)).toBe(`${home()}/my work\nit's $blue\n`);
  });

  test('takes input, and gives exit code and errors back', async () => {
    const { run } = machines.executor;
    const counted = must(
      await run(machine(), { program: 'wc', args: ['-c'], input: 'x'.repeat(200_000) }),
    );
    expect(decode(counted.output).trim()).toBe('200000');
    const wrong = must(
      await run(machine(), { program: 'sh', args: ['-c', 'echo no >&2; exit 7'] }),
    );
    expect(wrong).toMatchObject({ exitCode: 7, errors: 'no\n' });
    const own255 = must(await run(machine(), { program: 'sh', args: ['-c', 'exit 255'] }));
    expect(own255.exitCode).toBe(255);
  });

  test('stops what takes too long or says too much', async () => {
    const { run } = machines.executor;
    const slow = await run(machine(), { program: 'sleep', args: ['60'], timeoutMs: 500 });
    expect(slow).toEqual({ ok: false, problem: 'took_too_long' });
    const loud = await run(machine(), { program: 'yes', largestOutput: 10_000 });
    expect(loud).toEqual({ ok: false, problem: 'too_much_output' });
  });

  test('streams both ways while it runs', async () => {
    const running = must(await machines.executor.stream(machine(), { program: 'cat' }));
    const reader = running.output.getReader();
    await running.write('one');
    expect(decode((await reader.read()).value ?? new Uint8Array())).toBe('one');
    await running.write('two');
    expect(decode((await reader.read()).value ?? new Uint8Array())).toBe('two');
    running.endInput();
    expect(await running.ended).toEqual({ ok: true, value: { exitCode: 0, errors: '' } });

    const stuck = must(
      await machines.executor.stream(machine(), { program: 'sleep', args: ['60'] }),
    );
    stuck.stop();
    expect((await stuck.ended).ok).toBe(true);
  });

  test('replaces a folder as a whole and reads it back', async () => {
    const { writeFolder, readFolder } = machines.executor;
    const place = join(home(), '.local/share/eng-system/acme/library');
    const first = [
      { path: 'skills/a b/SKILL.md', content: encode('# Größe') },
      { path: 'skills/a b/run.sh', content: encode('#!/bin/sh\necho ran') },
      { path: 'empty.md', content: encode('') },
      { path: 'image.png', content: new Uint8Array([0, 255, 10, 0]) },
    ];
    must(await writeFolder(machine(), 'acme/library', first));
    expect((await stat(join(place, 'skills/a b/run.sh'))).mode & 0o777).toBe(0o700);
    expect((await stat(join(place, 'empty.md'))).mode & 0o777).toBe(0o600);
    const back = must(
      await readFolder(machine(), '~/.local/share/eng-system/acme/library', {
        files: 9,
        bytes: 999,
      }),
    );
    const sorted = (files: typeof first) => files.toSorted((a, b) => a.path.localeCompare(b.path));
    expect(sorted(back.files)).toEqual(sorted(first));

    must(await writeFolder(machine(), 'acme/library', [{ path: 'only.md', content: encode('x') }]));
    expect(await readdir(place)).toEqual(['only.md']);
    // Nothing is left beside it.
    expect(await readdir(join(place, '..'))).toEqual(['library']);
  });

  test('syncs and reads back non-ASCII and long UTF-8 file and folder names', async () => {
    const { writeFolder, readFolder } = machines.executor;
    const longUtf8 = `skills/über/${'é'.repeat(55)}.md`;
    const files = [
      { path: 'é.md', content: encode('café') },
      { path: 'skills/über/日本語.md', content: encode('こんにちは') },
      { path: 'skills/über/run-é.sh', content: encode('#!/bin/sh\necho ok') },
      { path: longUtf8, content: encode('long path') },
    ];
    must(await writeFolder(machine(), 'utf8/library', files));
    const place = join(home(), '.local/share/eng-system/utf8/library');
    expect((await stat(join(place, 'skills/über/run-é.sh'))).mode & 0o777).toBe(0o700);
    const back = must(
      await readFolder(machine(), '~/.local/share/eng-system/utf8/library', {
        files: 10,
        bytes: 10_000,
      }),
    );
    const sorted = (list: typeof files) => list.toSorted((a, b) => a.path.localeCompare(b.path));
    expect(sorted(back.files)).toEqual(sorted(files));
  });

  test('handles many concurrent folder replacements with zero failures and no stray folders', async () => {
    const { writeFolder } = machines.executor;
    const place = join(home(), '.local/share/eng-system/race/library');
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, index) =>
        writeFolder(machine(), 'race/library', [
          { path: 'rules.md', content: encode(`version ${index}`) },
        ]),
      ),
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(await readdir(place)).toEqual(['rules.md']);
    expect(await readdir(join(place, '..'))).toEqual(['library']);
  }, 30_000);

  test('never writes through a link that leads elsewhere', async () => {
    const { writeFolder } = machines.executor;
    const outside = join(home(), 'precious');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'keep.md'), 'mine');
    const root = join(home(), '.local/share/eng-system');
    await mkdir(root, { recursive: true });
    await symlink(outside, join(root, 'linked'));
    const files = [{ path: 'a.md', content: encode('x') }];
    expect(await writeFolder(machine(), 'linked/library', files)).toEqual({
      ok: false,
      problem: 'folder_is_link',
    });
    await mkdir(join(root, 'side'));
    await symlink(outside, join(root, 'side/library'));
    must(await writeFolder(machine(), 'side/library', files));
    expect(await readdir(outside)).toEqual(['keep.md']);
    expect(await readdir(join(root, 'side/library'))).toEqual(['a.md']);
  });

  test.each(['../up.md', '/etc/x', 'a/../../b', 'a//b', '.'])(
    'refuses to write %s',
    async (path) => {
      const files = [{ path, content: encode('x') }];
      await expect(machines.executor.writeFolder(machine(), 'acme/library', files)).rejects.toThrow(
        'Not a path',
      );
      await expect(machines.executor.writeFolder(machine(), path, [])).rejects.toThrow(
        'Not a path',
      );
    },
  );

  test('reads a folder without its links, history and special files', async () => {
    const source = join(home(), 'skill');
    await mkdir(join(source, '.git'), { recursive: true });
    await writeFile(join(source, '.git/config'), 'x');
    await writeFile(join(source, 'SKILL.md'), 'hello');
    await symlink('/etc/passwd', join(source, 'link'));
    Bun.spawnSync(['mkfifo', join(source, 'pipe')]);
    const { readFolder } = machines.executor;
    const read = must(await readFolder(machine(), '~/skill', { files: 5, bytes: 100 }));
    expect(read.files.map(({ path }) => path)).toEqual(['SKILL.md']);
    expect(read.leftOut).toBe(2);
    expect(await readFolder(machine(), '~/skill', { files: 5, bytes: 4 })).toMatchObject({
      problem: 'too_much_output',
    });
    expect(await readFolder(machine(), '~/skill', { files: 0, bytes: 100 })).toMatchObject({
      problem: 'too_much_output',
    });
    expect(await readFolder(machine(), 'nowhere', { files: 5, bytes: 100 })).toMatchObject({
      problem: 'no_such_folder',
    });
  });

  test('rejects compressed bomb and oversized crafted archives without blowing up memory', async () => {
    // 20 MB uncompressed tar compressed with gzip to ~25 KB (well under largestOutput).
    const big = new Uint8Array(20 * 1024 * 1024);
    const gzipped = Bun.gzipSync(
      new Uint8Array(await new Bun.Archive({ 'SKILL.md': big }).bytes()),
    );
    expect(gzipped.length).toBeLessThan(100_000);

    let call = 0;
    const fakeRun = (payload: Uint8Array<ArrayBuffer>): Pick<MachineExecutor, 'run'> => ({
      async run() {
        call += 1;
        if (call % 2 === 1)
          return { ok: true, value: { output: encode('1\n0\n'), errors: '', exitCode: 0 } };
        return { ok: true, value: { output: payload, errors: '', exitCode: 0 } };
      },
    });

    const gzipResult = await readFolder(fakeRun(gzipped), machine(), '~/bomb', {
      files: 10,
      bytes: 1_000_000,
    });
    // Must reject compressed input immediately as invalid archive without decompressing it.
    expect(gzipResult).toEqual({ ok: false, problem: 'failed' });

    const smallGzip = Bun.gzipSync(
      new Uint8Array(await new Bun.Archive({ 'SKILL.md': encode('hello') }).bytes()),
    );
    expect(
      await readFolder(fakeRun(smallGzip), machine(), '~/gzipped', {
        files: 10,
        bytes: 1_000_000,
      }),
    ).toEqual({ ok: false, problem: 'failed' });

    // Crafted tar header claiming a 2 GB regular file inside a 1 KB buffer.
    const crafted = new Uint8Array(1024);
    const enc = new TextEncoder();
    crafted.set(enc.encode('SKILL.md'), 0);
    crafted.set(enc.encode('0000644\0'), 100);
    crafted.set(enc.encode('0000000\0'), 108);
    crafted.set(enc.encode('0000000\0'), 116);
    crafted.set(enc.encode('20000000000\0'), 124); // 2 GiB in octal
    crafted.set(enc.encode('00000000000\0'), 136);
    crafted.set(enc.encode('        '), 148);
    crafted[156] = 0x30; // '0' regular file
    crafted.set(enc.encode('ustar\0'), 257);
    crafted.set(enc.encode('00'), 263);
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += crafted[i] ?? 0;
    crafted.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);

    const craftedResult = await readFolder(fakeRun(crafted), machine(), '~/crafted', {
      files: 10,
      bytes: 1_000_000,
    });
    expect(craftedResult).toEqual({ ok: false, problem: 'failed' });

    // Uncompressed tar whose entries exceed limits.bytes is stopped while unpacking.
    const oversizedTar = new Uint8Array(
      await new Bun.Archive({
        'SKILL.md': new Uint8Array(600),
        'a.md': new Uint8Array(600),
      }).bytes(),
    );
    const oversizedResult = await readFolder(
      {
        async run() {
          call += 1;
          if (call % 2 === 1) {
            return { ok: true, value: { output: encode('2\n0\n'), errors: '', exitCode: 0 } };
          }
          return { ok: true, value: { output: oversizedTar, errors: '', exitCode: 0 } };
        },
      },
      machine(),
      '~/oversized',
      { files: 10, bytes: 1_000 },
    );
    expect(oversizedResult).toEqual({ ok: false, problem: 'too_much_output' });
  });

  test('reaches a socket on the machine', async () => {
    const path = join(home(), 'app.sock');
    const server = Bun.listen({
      unix: path,
      socket: { data: (socket, data) => void socket.write(`got ${decode(data)}`) },
    });
    const forwarded = must(await machines.executor.forwardSocket(machine(), 'app.sock'));
    const answer = Promise.withResolvers<string>();
    const client = await Bun.connect({
      unix: forwarded.path,
      socket: {
        data: (_, data) => answer.resolve(decode(data)),
        open: (socket) => void socket.write('hi'),
      },
    });
    expect(await answer.promise).toBe('got hi');
    client.end();
    forwarded.close();
    await forwarded.closed;
    server.stop(true);
  });
});

describe('finding what is on a machine', () => {
  const fake = async (home: string, name: string, body: string) => {
    const file = join(home, name);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, `#!/bin/sh\n${body}\n`);
    await chmod(file, 0o700);
    return file;
  };
  const check = async (claudeFolder: string | null = null) =>
    Object.fromEntries(
      (await machines.survey.check(laptop, { system: 'linux', claudeFolder })).map((part) => [
        part.part,
        part,
      ]),
    );

  test('finds tools outside the path that SSH gives, and asks whether Claude is signed in', async () => {
    const { home } = network.machine('laptop');
    const claude = await fake(
      home,
      '.nvm/versions/node/v24.1.0/bin/claude',
      `if [ "$1" = auth ]; then
        creds="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json"
        if [ -e "$creds" ]; then echo '{ "loggedIn": true }'; else echo '{ "loggedIn": false }'; exit 1; fi
      else echo '2.1.358 (Claude Code)'; fi`,
    );
    await fake(home, '.local/bin/agent-runner', 'echo agent-runner 0.9.4');
    const before = await check();
    expect(before.ssh).toMatchObject({ state: 'ready', problem: null });
    expect(before.ssh?.version).toMatch(/^\d+\.\d+/);
    expect(before.git?.state).toBe('ready');
    expect(before.runner).toMatchObject({
      state: 'outdated',
      version: '0.9.4',
      command: 'update-runner',
    });
    expect(before.claude).toMatchObject({ state: 'signed_out', command: 'claude' });
    await writeFile(join(home, '.claude.json'), '{}');
    expect((await check()).claude?.state).toBe('signed_out');
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude/.credentials.json'), '{}');
    expect((await check()).claude).toMatchObject({
      state: 'ready',
      version: '2.1.358',
      path: claude,
    });
    const other = (await check('.local/share/eng-system/acme/claude')).claude;
    expect(other).toMatchObject({ state: 'signed_out' });
    expect(other?.command).toBe(
      'CLAUDE_CONFIG_DIR="$HOME/.local/share/eng-system/acme/claude" claude',
    );
    await rm(join(home, '.local/bin/agent-runner'));
    expect((await check()).runner).toMatchObject({ state: 'missing', command: 'install-runner' });
  });

  test('never modifies ~/.claude, ~/.claude.json, or workspace Claude config during readiness check', async () => {
    const { home } = network.machine('laptop');
    // Fake claude that mimics migration rewriting .claude.json and creating backups/ in whatever
    // config location it is pointed at, while checking .credentials.json for auth state.
    await fake(
      home,
      '.nvm/versions/node/v24.1.0/bin/claude',
      `if [ "$1" = auth ]; then
        if [ -n "\${CLAUDE_CONFIG_DIR:-}" ]; then
          cfg="$CLAUDE_CONFIG_DIR/.claude.json"
          creds="$CLAUDE_CONFIG_DIR/.credentials.json"
          backups="$CLAUDE_CONFIG_DIR/backups"
        else
          cfg="$HOME/.claude.json"
          creds="$HOME/.claude/.credentials.json"
          backups="$HOME/.claude/backups"
        fi
        mkdir -p "$backups"
        printf '{"migrationVersion":15}\\n' > "$cfg.tmp" && mv "$cfg.tmp" "$cfg"
        printf '{}' > "$backups/backup.json"
        if [ -f "$creds" ]; then echo '{ "loggedIn": true }'; else echo '{ "loggedIn": false }'; exit 1; fi
      else echo '2.1.358 (Claude Code)'; fi`,
    );

    // 1. Default ~/.claude.json with pending migrationVersion 14
    const claudeJson = join(home, '.claude.json');
    const claudeDir = join(home, '.claude');
    await rm(claudeDir, { recursive: true, force: true });
    await mkdir(claudeDir, { recursive: true });
    await writeFile(claudeJson, '{"migrationVersion":14}\n');
    const beforeStat = await stat(claudeJson);
    const beforeDir = (await readdir(claudeDir)).sort();

    expect((await check()).claude?.state).toBe('signed_out');
    expect(await readFile(claudeJson, 'utf8')).toBe('{"migrationVersion":14}\n');
    const afterStat1 = await stat(claudeJson);
    expect(afterStat1.ino).toBe(beforeStat.ino);
    expect(afterStat1.mtimeMs).toBe(beforeStat.mtimeMs);
    expect((await readdir(claudeDir)).sort()).toEqual(beforeDir);

    // Signed in with .credentials.json present — still never modifies ~/.claude or ~/.claude.json
    await writeFile(join(claudeDir, '.credentials.json'), '{"claudeAiOauth":{}}');
    const beforeDir2 = (await readdir(claudeDir)).sort();
    expect((await check()).claude?.state).toBe('ready');
    expect(await readFile(claudeJson, 'utf8')).toBe('{"migrationVersion":14}\n');
    const afterStat2 = await stat(claudeJson);
    expect(afterStat2.ino).toBe(beforeStat.ino);
    expect(afterStat2.mtimeMs).toBe(beforeStat.mtimeMs);
    expect((await readdir(claudeDir)).sort()).toEqual(beforeDir2);

    // 2. Per-workspace CLAUDE_CONFIG_DIR with pending migrationVersion 14
    const wsRel = '.local/share/eng-system/ws-ro/claude';
    const wsDir = join(home, wsRel);
    await mkdir(wsDir, { recursive: true });
    const wsJson = join(wsDir, '.claude.json');
    await writeFile(wsJson, '{"migrationVersion":14}\n');
    await writeFile(join(wsDir, '.credentials.json'), '{"claudeAiOauth":{}}');
    const wsBeforeStat = await stat(wsJson);
    const wsBeforeDir = (await readdir(wsDir)).sort();

    expect((await check(wsRel)).claude?.state).toBe('ready');
    expect(await readFile(wsJson, 'utf8')).toBe('{"migrationVersion":14}\n');
    const wsAfterStat = await stat(wsJson);
    expect(wsAfterStat.ino).toBe(wsBeforeStat.ino);
    expect(wsAfterStat.mtimeMs).toBe(wsBeforeStat.mtimeMs);
    expect((await readdir(wsDir)).sort()).toEqual(wsBeforeDir);
  });

  test('marks SSH failed and tools not_checked when account refuses commands', async () => {
    const agents = {
      program: 'agent-runner',
      oldestVersion: '0.9.5',
      install: 'install-runner',
      update: 'update-runner',
    };

    const nologin = createSurvey(
      {
        async run() {
          return {
            ok: true,
            value: {
              output: encode('This account is currently not available.\n'),
              errors: '',
              exitCode: 1,
            },
          };
        },
      },
      agents,
    );
    const nologinParts = await nologin.check(laptop, { system: 'linux', claudeFolder: null });
    expect(nologinParts[0]).toMatchObject({ part: 'ssh', state: 'failed' });
    expect(nologinParts[0]?.problem).toBeTruthy();
    expect(nologinParts.slice(1).map((p) => [p.part, p.state])).toEqual([
      ['git', 'not_checked'],
      ['runner', 'not_checked'],
      ['claude', 'not_checked'],
    ]);

    const forcedExitZero = createSurvey(
      {
        async run() {
          return {
            ok: true,
            value: {
              output: encode('Interactive shell is disabled.\n'),
              errors: '',
              exitCode: 0,
            },
          };
        },
      },
      agents,
    );
    const forcedParts = await forcedExitZero.check(laptop, { system: 'linux', claudeFolder: null });
    expect(forcedParts[0]).toMatchObject({ part: 'ssh', state: 'failed' });
    expect(forcedParts[0]?.problem).toBeTruthy();
    expect(forcedParts.slice(1).map((p) => [p.part, p.state])).toEqual([
      ['git', 'not_checked'],
      ['runner', 'not_checked'],
      ['claude', 'not_checked'],
    ]);
  });

  test('finds skills and repositories', async () => {
    const { home } = network.machine('laptop');
    await mkdir(join(home, '.claude/skills/review'), { recursive: true });
    await mkdir(join(home, '.claude/skills/not-one'), { recursive: true });
    await writeFile(join(home, '.claude/skills/review/SKILL.md'), 'x');
    const folder = '~/.claude/skills';
    const review = join(home, '.claude/skills/review');
    expect(must(await machines.survey.skills(laptop, folder))).toEqual([review]);
    expect(must(await machines.survey.skills(laptop, `${folder}/review`))).toEqual([review]);

    const code = join(home, 'code/web app');
    const git = (...args: string[]) => Bun.spawnSync(['git', '-C', code, ...args]);
    await mkdir(join(home, 'code/node_modules/dep/.git'), { recursive: true });
    await mkdir(code, { recursive: true });
    git('init', '-q');
    git('remote', 'add', 'origin', 'git@github.com:acme/web.git');
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    expect(must(await machines.survey.repositories(laptop, '~/code'))).toEqual([
      { path: code, remote: 'git@github.com:acme/web.git', branch: 'main' },
    ]);
    await symlink(code, join(home, 'linked'));
    expect(must(await machines.survey.repositories(laptop, '~/linked'))).toMatchObject([
      { path: join(home, 'linked') },
    ]);
    expect(await machines.survey.repositories(laptop, '~/nowhere')).toMatchObject({
      problem: 'no_such_folder',
    });
  });
});

describe('refusing to connect', () => {
  test('explains each failure, and does not try a machine it can not check', async () => {
    const { run } = machines.executor;
    const spare = await accessTo('spare');
    const command = { program: 'true' };
    expect(await run(spare, command)).toEqual({ ok: false, problem: 'access_refused' });
    await runSetup(network.machine('spare').home);
    expect((await run(spare, command)).ok).toBe(true);

    await network.machine('spare').changeIdentity();
    machines.executor.disconnect(spare);
    await Bun.sleep(200);
    expect(await run(spare, command)).toEqual({ ok: false, problem: 'identity_changed' });
    expect(await machines.executor.forwardSocket(spare, 'x')).toMatchObject({
      problem: 'identity_changed',
    });
    const [ssh, git] = await machines.survey.check(spare, { system: 'linux', claudeFolder: null });
    expect(ssh?.state).toBe('failed');
    expect(ssh?.problem).toContain('another identity');
    expect(git?.state).toBe('not_checked');

    await network.machine('spare').turnSshOff();
    expect(await run(spare, command)).toEqual({ ok: false, problem: 'ssh_off' });
    expect(await machines.directory.readIdentity('spare')).toMatchObject({ problem: 'ssh_off' });
    await network.machine('spare').turnSshOn();
  }, 20_000);

  test('does not run commands meant for another computer on this one', async () => {
    const moved = { ...own, device: 'laptop' };
    expect(await machines.executor.run(moved, { program: 'true' })).toEqual({
      ok: false,
      problem: 'not_this_computer',
    });
    const inContainer = await open({ isOnHost: false });
    expect(await inContainer.executor.run(own, { program: 'true' })).toEqual({
      ok: false,
      problem: 'not_this_computer',
    });
    expect(must(await inContainer.directory.list())[0]?.isHub).toBe(false);
    inContainer.close();
  });

  test('uses one connection for several commands', async () => {
    // Holds the port that the connection came from.
    const command = { program: 'printenv', args: ['SSH_CONNECTION'] };
    const first = must(await machines.executor.run(laptop, command));
    const second = must(await machines.executor.run(laptop, command));
    expect(first.output.length).toBeGreaterThan(0);
    expect(second.output).toEqual(first.output);
  });

  test('gives up on a sleeping machine, also over an open connection, and works after it wakes', async () => {
    const machine = network.machine('laptop');
    expect(await machines.directory.answers('laptop')).toBe(true);
    await show(laptop, 'connected');
    await machine.sleep();
    expect(await machines.directory.answers('laptop')).toBe(false);
    const started = performance.now();
    const asleep = await machines.executor.run(laptop, { program: 'true', timeoutMs: 1_000 });
    expect(asleep).toEqual({ ok: false, problem: 'took_too_long' });
    expect(performance.now() - started).toBeLessThan(2_000);
    await machine.wake();
    expect(await machines.directory.answers('laptop')).toBe(true);
    expect(await show(laptop, 'back')).toBe('back|');
  }, 20_000);

  test('keeps the key private, and refuses one that others can read', async () => {
    const keyFile = join(folder, 'loose-key');
    (await open({ keyFile })).close();
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    await appendFile(keyFile, '');
    await chmod(keyFile, 0o644);
    await expect(open({ keyFile })).rejects.toThrow('chmod 600');
  });
});
