import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { agentProgram, createAgentRuntime } from '@eng/agent-runtime';
import type { AgentTool } from '@eng/contracts';
import type { AgentHost, AgentLaunch, AgentResult, AgentSighting } from '@eng/core';
import { openMachines } from '@eng/machines';
import { installStandInTools, startSshNetwork, testAgentRuntime } from '@eng/testing';
import { endRunner } from './end-runner';

// The real runner in sessions and home folders of its own, over real SSH servers on this computer.
// Only the tools are stand-ins, which draw the same kinds of screens and need no account.

const program = Bun.which(agentProgram.program);
if (!program) throw new Error('Install the program that keeps agents running to run these tests');

async function createLaptop() {
  const network = await startSshNetwork(['laptop']);
  const { home, user, sleep, wake } = network.machine('laptop');
  const open = () =>
    openMachines({
      keyFile: join(network.folder, 'ssh-key'),
      folder: network.folder,
      home: network.home,
      tailscale: network.tailscale,
      localNetworks: 'off',
      nameLookup: network.nameLookup,
      sshPort: network.port,
      isOnHost: true,
      agents: agentProgram,
    });
  let machines = await open();
  const setup = Bun.spawnSync(['sh', '-c', machines.setupScript], { env: { HOME: home } });
  if (setup.exitCode !== 0) throw new Error(setup.stderr.toString());
  await installStandInTools(home);
  // Without this a new zsh asks how to set it up.
  await writeFile(join(home, '.zshrc'), '');
  await symlink(program ?? '', join(home, '.local/bin', agentProgram.program));
  const folder = join(home, "a folder's $(touch no)");
  await mkdir(folder);
  const identity = await machines.directory.readIdentity({ device: 'laptop', login: null });
  if (!identity.ok) throw new Error(identity.problem);
  const machine = { id: 'laptop', device: 'laptop', login: { user, ...identity.value } };
  for (const place of ['work', 'side']) {
    const rules = { path: 'rules.md', content: new TextEncoder().encode(place) };
    await machines.executor.writeFolder(machine, `${place}/library`, [rules]);
  }
  // The runner's sockets are in one folder for the whole user, also those of other tests.
  const sessionOf = (id: string) => `eng-test-${id}-${crypto.randomUUID().slice(0, 8)}`;
  const hostOf = (id: string): AgentHost => ({ machine, session: sessionOf(id) });
  const [host, otherHost] = [hostOf('work'), hostOf('side')];
  let runtime = createAgentRuntime(machines.executor);
  return {
    home,
    folder,
    sleep,
    wake,
    machine,
    host,
    otherHost,
    runtime,
    /** A hub that starts again knows nothing of its earlier connections. */
    async restartHub() {
      machines.close();
      machines = await open();
      runtime = createAgentRuntime(machines.executor);
      return runtime;
    },
    runs: async (tool: AgentTool = 'claude') =>
      (await readFile(join(home, `${tool}-runs.jsonl`), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    async stop() {
      for (const { session } of [host, otherHost]) endRunner(session ?? '', home);
      machines.close();
      await network.stop();
    },
  };
}

testAgentRuntime(async () => {
  const laptop = await createLaptop();
  const { runtime, host } = laptop;
  const send = async (id: string, text: string) => unwrap(await runtime.prompt(host, id, text));
  return {
    ...laptop,
    work: async () => {},
    ask: (id) => send(id, 'ask'),
    askTwice: (id) => send(id, 'ask twice'),
    async runInShell(id) {
      const size = { columns: 90, rows: 30 };
      const terminal = unwrap(await runtime.openTerminal(host, id, size, () => {}));
      terminal.press('sleep 300\r');
      terminal.close();
    },
  };
});

const settingsFor = (library: string) =>
  `{"permissions":{"disableBypassPermissionsMode":"disable","allow":["Read(/${library}/**)"]}}`;

describe('Agents on a real machine', () => {
  let laptop: Awaited<ReturnType<typeof createLaptop>>;
  const conversation = crypto.randomUUID();

  beforeAll(async () => {
    laptop = await createLaptop();
  });
  afterAll(() => laptop.stop());

  const launch = (more: Partial<AgentLaunch> = {}): AgentLaunch => ({
    agentId: 'one',
    tool: 'claude',
    model: null,
    conversation,
    prompt: "-- Fix it's $(touch no) `touch no`; ask\u001b[201~\u0003\nsecond line",
    permissions: 'manual',
    folder: laptop.folder,
    workspaceFolder: 'work',
    library: 'work/library',
    claudeFolder: 'work/claude',
    staysLocal: false,
    standingRule: null,
    hubTools: null,
    ...more,
  });

  async function sight(
    isWanted: (sighting: AgentSighting) => boolean,
    { runtime, host } = laptop,
  ): Promise<AgentSighting> {
    const { promise, resolve, reject } = Promise.withResolvers<AgentSighting>();
    const timer = setTimeout(() => reject(new Error('It was not seen')), 25_000);
    const watching = runtime.watch(host, (sighting) => isWanted(sighting) && resolve(sighting));
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      watching.stop();
    }
  }
  async function until(isTrue: () => Promise<boolean>) {
    const giveUpAt = performance.now() + 15_000;
    while (!(await isTrue())) {
      if (performance.now() > giveUpAt) throw new Error('It did not happen');
      await Bun.sleep(100);
    }
  }
  const does = (activity: string) => (sighting: AgentSighting) =>
    sighting.ok && sighting.agents.get('one')?.activity === activity;

  async function screenAfter(act: () => Promise<unknown>, isDone: (text: string) => boolean) {
    let text = '';
    const size = { columns: 100, rows: 40 };
    const terminal = unwrap(
      await laptop.runtime.openTerminal(laptop.host, 'one', size, (screen) => {
        text += screen.text;
      }),
    );
    await act();
    const giveUpAt = performance.now() + 10_000;
    while (!isDone(text) && performance.now() < giveUpAt) await Bun.sleep(20);
    terminal.close();
    return text;
  }

  /** It goes on in a new conversation, although its tool still knows the one before. */
  async function cleared(agentId: string) {
    const { runtime, host } = laptop;
    const at = (isIt: (id: string) => boolean) => (sighting: AgentSighting) => {
      const id = sighting.ok ? sighting.agents.get(agentId)?.conversation?.id : undefined;
      return id !== undefined && isIt(id);
    };
    const before = await sight(at(() => true));
    const old = before.ok ? before.agents.get(agentId)?.conversation?.id : undefined;
    unwrap(await runtime.prompt(host, agentId, '/clear'));
    await sight(at((id) => id !== old));
  }

  test('what it is started with reaches Claude as it is, and no shell', async () => {
    unwrap(await laptop.runtime.start(laptop.host, launch()));
    const [run] = await laptop.runs();
    const library = join(laptop.home, 'work', 'library');
    const emptyMcp = join(laptop.home, 'work', 'empty-mcp.json');
    expect(JSON.parse(await readFile(emptyMcp, 'utf8'))).toEqual({ mcpServers: {} });
    expect(run.args).toEqual([
      ...['--permission-mode', 'manual'],
      ...['--settings', settingsFor(library)],
      ...['--strict-mcp-config', '--mcp-config', emptyMcp],
      ...['--plugin-dir', library],
      ...['--append-system-prompt-file', join(library, 'rules.md')],
      ...['--session-id', conversation, '--'],
      "-- Fix it's $(touch no) `touch no`; ask[201~\nsecond line",
    ]);
    expect(run.cwd).toBe(laptop.folder);
    expect(run.config).toBe(join(laptop.home, 'work', 'claude'));
    for (const place of [laptop.home, laptop.folder]) {
      expect(await Bun.file(join(place, 'no')).exists()).toBe(false);
    }
  }, 60_000);

  test('it goes on without the hub, and answers the hub that comes after', async () => {
    await sight(does('asking'));
    const runtime = await laptop.restartHub();
    laptop = { ...laptop, runtime };
    await sight(does('asking'));
    const question = unwrap(await runtime.question(laptop.host, 'one'));
    expect(question?.text).toContain('Bash command');
    const answer = { questionId: question?.id ?? '', key: '2' };
    expect(unwrap(await runtime.answer(laptop.host, 'one', answer))).toBe('No');
    await sight(does('waiting'));
    expect(await readFile(join(laptop.folder, 'answer.txt'), 'utf8')).toBe('2');
  }, 60_000);

  test('its screen has colours, and nothing that reaches out of it', async () => {
    const text = await screenAfter(
      async () => unwrap(await laptop.runtime.prompt(laptop.host, 'one', 'colours')),
      (screen) => screen.includes('link'),
    );
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that is how colours are written.
    expect(text).toMatch(/\u001b\[[0-9;]*(31|38;5;1)[0-9;]*m/);
    expect(text).not.toContain('\u001b]');
    expect(text).not.toContain('evil.example');
    await sight(does('waiting'));
  }, 60_000);

  test('pasted text is typed and never pressed', async () => {
    let typed = '';
    const size = { columns: 100, rows: 40 };
    const terminal = unwrap(
      await laptop.runtime.openTerminal(laptop.host, 'one', size, ({ text }) => {
        typed += text;
      }),
    );
    terminal.paste('pasted\r\u001b[201~\u0003\rtext');
    terminal.press('!');
    await Bun.sleep(1_000);
    expect(typed).toContain('pasted');
    terminal.press('\u007f'.repeat('pasted\n[201~\ntext!'.length));
    await Bun.sleep(300);
    terminal.close();
    expect(await laptop.runs()).toHaveLength(1);
  }, 60_000);

  test('a prompt that ends in a file is sent, and one that is not taken leaves nothing', async () => {
    const { runtime, host, home } = laptop;
    const kept = join(home, 'work/claude/projects/x', `${conversation}.jsonl`);
    const told = async () => (await readFile(kept, 'utf8')).match(/"text":"[^"]*"/g)?.at(-2);
    unwrap(await runtime.prompt(host, 'one', 'Read @notes.txt'));
    await sight(does('waiting'));
    expect(await told()).toBe('"text":"Read @notes.txt"');
    expect(await runtime.prompt(host, 'one', 'stuck: a prompt it does not take')).toMatchObject({
      problem: { kind: 'not_taken' },
    });
    unwrap(await runtime.prompt(host, 'one', 'The next one'));
    await sight(does('waiting'));
    expect(await told()).toBe('"text":"The next one"');
  }, 60_000);

  test('only files that were attached can be read, and only from their own folder', async () => {
    const { runtime, host, home, machine } = laptop;
    const attachments = '.local/share/eng-system/work/attachments';
    const folder = `${attachments}/one`;
    const at = (path: string) => join(home, attachments, path);
    const content = new Uint8Array(5 * 1024 * 1024).map((_, index) => index % 251);
    await mkdir(at('one'), { recursive: true });
    await mkdir(at('outside.laptop.t1.old'));
    await mkdir(at('outside.laptop.t2.new'));
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    for (const old of ['one', 'outside.laptop.t1.old']) await utimes(at(old), longAgo, longAgo);

    const attach = async (name: string) =>
      unwrap(await runtime.attach(host, 'one', folder, { name, content }));
    const read = (name: string, from = folder, largest = content.length) =>
      runtime.readAttachment(machine, from, { name, largest });
    expect(await attach("..//.a b'$(touch no).png")).toBe(at('one/a-b-touch-no-.png'));
    expect(await attach('shot.png')).toBe(at('one/shot.png'));
    expect(await attach('shot.png')).toBe(at('one/shot-2.png'));
    expect(await attach('...')).toBe(at('one/file'));
    const long = await attach(`${'写'.repeat(120)}.png`);
    expect(await read(long.split('/').at(-1) ?? '')).toEqual({ ok: true, value: content });
    expect(await read('shot-2.png')).toEqual({ ok: true, value: content });
    expect((await stat(at('one/shot.png'))).mode & 0o777).toBe(0o600);
    // Those of a session that was over long ago went meanwhile.
    expect(existsSync(at('outside.laptop.t1.old'))).toBe(false);
    expect(existsSync(at('outside.laptop.t2.new'))).toBe(true);

    await writeFile(join(home, 'secret.png'), 'secret');
    await symlink(join(home, 'secret.png'), at('one/link.png'));
    await symlink(home, at('linked'));
    await symlink(at('one'), at('sibling'));
    await mkdir(at('one/folder.png'));
    const gone = { ok: false, problem: { kind: 'not_found' } } as const;
    for (const name of ['link.png', 'folder.png', '../../secret.png', '..', '.', '', 'no\n.png']) {
      expect(await read(name)).toEqual(gone);
    }
    expect(await read('secret.png', `${attachments}/linked`)).toEqual(gone);
    expect(await read('shot.png', `${attachments}/sibling`)).toEqual(gone);
    expect(await read('shot.png', folder, content.length - 1)).toEqual(gone);

    // The user may keep `~/.local/share` elsewhere. Nothing is removed there.
    await rename(join(home, '.local/share'), join(home, 'elsewhere'));
    await symlink(join(home, 'elsewhere'), join(home, '.local/share'));
    const moved = (await attach('moved.png')).split('/').at(-1) ?? '';
    expect(await read(moved)).toEqual({ ok: true, value: content });
    expect(await read('secret.png', `${attachments}/linked`)).toEqual(gone);
    unwrap(await runtime.removeAttachments(machine, folder));
    expect(await read(moved)).toEqual({ ok: true, value: content });
    await rm(join(home, '.local/share'));
    await rename(join(home, 'elsewhere'), join(home, '.local/share'));

    // A link in the place of the folder leads to nothing that is removed or written.
    unwrap(await runtime.removeAttachments(machine, `${attachments}/linked`));
    expect(existsSync(join(home, 'secret.png'))).toBe(true);
    expect(
      await runtime.attach(host, 'one', `${attachments}/linked`, { name: 'x.png', content }),
    ).toMatchObject({ ok: false });
    expect(existsSync(join(home, 'x.png'))).toBe(false);
    unwrap(await runtime.removeAttachments(machine, folder));
    expect(existsSync(at('one'))).toBe(false);
    expect(await read('shot.png')).toEqual(gone);
  }, 60_000);

  test('nothing is sent to a box that someone left set to run a shell command', async () => {
    const { runtime, host, folder } = laptop;
    const size = { columns: 100, rows: 40 };
    const terminal = unwrap(await runtime.openTerminal(host, 'one', size, () => {}));
    terminal.press('!');
    await Bun.sleep(300);
    expect(await runtime.prompt(host, 'one', 'touch it')).toMatchObject({
      problem: { kind: 'in_shell' },
    });
    terminal.press('\u007f');
    terminal.close();
    await terminal.closed;
    expect(existsSync(join(folder, 'shell.txt'))).toBe(false);
  }, 60_000);

  test('an answer waits for who types, and answers only what it was given for', async () => {
    const { runtime, host, folder } = laptop;
    await rm(join(folder, 'answer.txt'));
    unwrap(await runtime.prompt(host, 'one', 'ask twice'));
    await sight(does('asking'));
    const first = unwrap(await runtime.question(host, 'one'));
    const size = { columns: 100, rows: 40 };
    const terminal = unwrap(await runtime.openTerminal(host, 'one', size, () => {}));
    terminal.press('2');
    const late = { questionId: first?.id ?? '', key: '1' };
    expect(await runtime.answer(host, 'one', late)).toMatchObject({
      problem: { kind: 'other_question' },
    });
    terminal.close();
    expect(await readFile(join(folder, 'answer.txt'), 'utf8')).toBe('2');
    const second = unwrap(await runtime.question(host, 'one'));
    unwrap(await runtime.answer(host, 'one', { questionId: second?.id ?? '', key: '1' }));
    expect(await readFile(join(folder, 'answer.txt'), 'utf8')).toBe('21');
    await sight(does('waiting'));
  }, 60_000);

  test('a screen that is not known is not called waiting, and gets no prompt', async () => {
    unwrap(await laptop.runtime.prompt(laptop.host, 'one', 'unknown screen'));
    await sight(does('unclear'));
    expect(await laptop.runtime.prompt(laptop.host, 'one', 'Hello')).toMatchObject({
      problem: { kind: 'unclear' },
    });
  }, 60_000);

  test('after a stop it goes on with the same conversation, without the first prompt', async () => {
    unwrap(await laptop.runtime.stop(laptop.host, 'one'));
    await sight((sighting) => sighting.ok && sighting.agents.size === 0);
    unwrap(await laptop.runtime.start(laptop.host, launch()));
    const library = join(laptop.home, 'work', 'library');
    const emptyMcp = join(laptop.home, 'work', 'empty-mcp.json');
    const { args } = (await laptop.runs()).at(-1);
    expect(args).toEqual([
      ...['--permission-mode', 'manual'],
      ...['--settings', settingsFor(library)],
      ...['--strict-mcp-config', '--mcp-config', emptyMcp],
      ...['--plugin-dir', library],
      ...['--append-system-prompt-file', join(library, 'rules.md')],
      ...['--resume', conversation],
    ]);
    await cleared('one');
  }, 60_000);

  test('the token of the hub reaches each tool in a file that only the user can read', async () => {
    const { runtime, host, home, folder } = laptop;
    const post = { name: 'post', enabled: true, transport: { type: 'stdio' } };
    await writeFile(join(home, 'codex-servers.json'), JSON.stringify([post]));
    const hubTools = { address: 'http://127.0.0.1:1/mcp', token: 'eng_work_the-token' };
    const files = { claude: 'mcp.json', codex: 'headers.json' };
    const standingRule = "Only commit, it's $(touch no).";
    await mkdir(join(home, 'work/library'), { recursive: true });
    await writeFile(join(home, 'work/library/rules.md'), 'Synced rule\n');
    for (const tool of ['claude', 'codex'] as const) {
      const agentId = `with-${tool}`;
      const wanted = { agentId, tool, prompt: 'Hello', hubTools, standingRule };
      const conversation = tool === 'claude' ? crypto.randomUUID() : null;
      unwrap(await runtime.start(host, launch({ ...wanted, conversation })));
      const file = join(home, 'work/mcp', agentId, files[tool]);
      expect(await readFile(file, 'utf8')).toContain('"Authorization":"Bearer eng_work_the-token"');
      expect((await stat(file)).mode & 0o777).toBe(0o600);

      const processes = await Array.fromAsync(
        new Bun.Glob('[0-9]*').scan({ cwd: '/proc', onlyFiles: false }),
      );
      for (const pid of processes) {
        for (const part of ['cmdline', 'environ']) {
          const text = await readFile(join('/proc', pid, part), 'utf8').catch(() => '');
          expect(text).not.toContain(hubTools.token);
        }
      }
      expect(existsSync(join(folder, '.agents'))).toBe(false);
      const { args } = (await laptop.runs(tool)).at(-1);
      const given = args.join(' ');
      if (tool === 'claude') {
        expect(given).toContain(`--strict-mcp-config --mcp-config ${file}`);
        const rules = args[args.indexOf('--append-system-prompt-file') + 1];
        expect(await readFile(rules, 'utf8')).toBe(`Synced rule\n\n${standingRule}\n`);
      }
      if (tool === 'codex') {
        expect(given).toContain(
          'mcp_servers={"post"={command="false",enabled=false},"eng-hub-with-cod"',
        );
        expect(given).toContain(`http_headers_helper="cat '${file}'"`);
        expect(args).toContain(`developer_instructions=${JSON.stringify(standingRule)}`);
      }
      unwrap(await runtime.stop(host, agentId));

      // One that starts without them keeps no token from before.
      unwrap(await runtime.start(host, launch({ ...wanted, conversation, hubTools: null })));
      expect(existsSync(file)).toBe(false);
      unwrap(await runtime.stop(host, agentId));
    }

    const agentId = 'with-agy';
    const wanted = { agentId, tool: 'agy' as const, conversation: null, prompt: 'Hello', hubTools };
    unwrap(await runtime.start(host, launch({ ...wanted, standingRule })));
    const own = join(home, 'work/mcp', agentId);
    expect((await readdir(own)).sort()).toEqual(['AGENTS.md', 'rules.md']);
    expect(await readFile(join(own, 'AGENTS.md'), 'utf8')).toBe(`${standingRule}\n`);
    const { args } = (await laptop.runs('agy')).at(-1);
    expect(args.join(' ')).toContain('"deny":["mcp(*)"');
    expect(args.join(' ')).toContain(`--add-dir ${own} `);
    expect(args.join(' ')).not.toContain('eng-hub');
    unwrap(await runtime.stop(host, agentId));
  }, 60_000);

  for (const tool of ['codex', 'agy'] as const) {
    test(`${tool} is asked, answered, read, stopped and continued in the same way`, async () => {
      const { runtime, host, home, folder, machine } = laptop;
      const post = { name: 'post', enabled: true, transport: { type: 'stdio' } };
      await writeFile(join(home, 'codex-servers.json'), JSON.stringify([post]));
      const wanted = { agentId: tool, tool, conversation: null, prompt: 'ask' };
      unwrap(await runtime.start(host, launch(wanted)));
      const at = (activity: string) => (sighting: AgentSighting) => {
        const seen = sighting.ok ? sighting.agents.get(tool) : undefined;
        return seen?.activity === activity && seen.conversation !== null;
      };
      await sight(at('asking'));
      const question = unwrap(await runtime.question(host, tool));
      const answer = { questionId: question?.id ?? '', key: '1' };
      expect(unwrap(await runtime.answer(host, tool, answer))).toBe('Yes');
      const waiting = await sight(at('waiting'));
      const id = (waiting.ok && waiting.agents.get(tool)?.conversation?.id) || '';
      const read = Promise.withResolvers<unknown>();
      const place = { tool, id, folder, claudeFolder: null };
      const followed = runtime.follow(
        machine,
        place,
        (told) => told.ok && read.resolve(told.items),
      );
      expect(await read.promise).toMatchObject([{ kind: 'prompt', text: 'ask' }]);
      followed.stop();

      unwrap(await runtime.stop(host, tool));
      unwrap(await runtime.start(host, launch({ ...wanted, conversation: id })));
      const again = await sight(at('waiting'));
      expect(again.ok && again.agents.get(tool)?.conversation?.id).toBe(id);
      const { args } = (await laptop.runs(tool)).at(-1);
      expect(args).toContain(id);
      expect(args).not.toContain('ask');

      // Each question is answered once, also when the tool calls all of them one turn.
      await rm(join(folder, 'answer.txt'), { force: true });
      unwrap(await runtime.prompt(host, tool, 'ask twice'));
      await sight(at('asking'));
      const same = unwrap(await runtime.question(host, tool));
      const twice = { questionId: same?.id ?? '', key: '1' };
      const answers = [runtime.answer(host, tool, twice), runtime.answer(host, tool, twice)];
      expect((await Promise.all(answers)).map(({ ok }) => ok)).toEqual([true, false]);
      expect(await readFile(join(folder, 'answer.txt'), 'utf8')).toBe('1');
      const next = unwrap(await runtime.question(host, tool));
      unwrap(await runtime.answer(host, tool, { questionId: next?.id ?? '', key: '1' }));
      await sight(at('waiting'));
      await cleared(tool);
      unwrap(await runtime.stop(host, tool));
    }, 60_000);
  }

  for (const tool of ['claude', 'codex', 'agy'] as const) {
    describe(`${tool} in a session of its own`, () => {
      const agentId = `own-${tool}`;
      const setup = () => ({
        ...{ tool, folder: laptop.folder, claudeFolder: 'work/claude', library: 'work/library' },
        conversation: null,
      });
      const at = (activity: string) => (sighting: AgentSighting) =>
        sighting.ok && sighting.agents.get(agentId)?.activity === activity;
      const question = async () => unwrap(await laptop.runtime.question(laptop.host, agentId));
      const press = async (label: string) => {
        const shown = await question();
        const [chosen] = [...(shown?.options ?? []), ...(shown?.actions ?? [])].filter(
          (each) => each.label === label,
        );
        const answer = { questionId: shown?.id ?? '', key: chosen?.key ?? 'none' };
        return laptop.runtime.answer(laptop.host, agentId, answer);
      };
      const settings = async () =>
        unwrap(await laptop.runtime.settings(laptop.host, agentId, setup()));
      const type = async (...keys: string[]) => {
        const size = { columns: 100, rows: 40 };
        const terminal = unwrap(
          await laptop.runtime.openTerminal(laptop.host, agentId, size, () => {}),
        );
        for (const key of keys) terminal.press(key);
        await Bun.sleep(300);
        terminal.close();
        await terminal.closed;
      };
      /** What reached its conversation, in order. */
      async function prompts() {
        const sighting = await sight(at('waiting'));
        const seen = sighting.ok ? sighting.agents.get(agentId)?.conversation : undefined;
        const read = Promise.withResolvers<string[]>();
        const { folder, runtime, machine } = laptop;
        const place = { tool, folder, id: seen?.id ?? '', claudeFolder: 'work/claude' };
        const followed = runtime.follow(machine, place, (told) => {
          if (!told.ok) return;
          read.resolve(told.items.flatMap((item) => (item.kind === 'prompt' ? item.text : [])));
        });
        // Nothing can be read before the first prompt.
        const found = await Promise.race([read.promise, Bun.sleep(2_000).then(() => [])]);
        followed.stop();
        return found;
      }

      test('asks whether to trust the folder, and only the press of the user answers', async () => {
        const { runtime, host, folder } = laptop;
        await writeFile(join(folder, 'untrusted'), '');
        const wanted = {
          agentId,
          tool,
          conversation: tool === 'claude' ? crypto.randomUUID() : null,
        };
        unwrap(await runtime.start(host, launch({ ...wanted, prompt: 'Hello' })));
        await until(async () => (await question()) !== null);
        await rm(join(folder, 'untrusted'));
        const shown = await question();
        expect(shown?.text).toContain('Do you trust');
        expect(shown?.options.map(({ label }) => label).toSorted()).toEqual([
          'No, exit',
          'Yes, I trust this folder',
        ]);
        const sent = await runtime.prompt(host, agentId, 'Go on');
        expect(sent.ok).toBe(false);
        expect(unwrap(await press('Yes, I trust this folder'))).toBe('Yes, I trust this folder');
        await until(async () => (await prompts()).length > 0);
        expect(await prompts()).toEqual(['Hello']);
      }, 60_000);

      test('changes its mode while it waits, and is asked again whether it did', async () => {
        const { runtime, host } = laptop;
        for (const permissions of ['auto', 'acceptEdits', 'manual'] as const) {
          unwrap(await runtime.permit(host, agentId, permissions));
          expect((await settings()).permissions).toBe(permissions);
        }
        expect(await question()).toBeNull();
        unwrap(await runtime.prompt(host, agentId, 'slow'));
        await sight(at('working'));
        expect(await runtime.permit(host, agentId, 'auto')).toMatchObject({
          problem: { kind: 'working' },
        });
        unwrap(await runtime.interrupt(host, agentId));
        await sight(at('waiting'));
      }, 60_000);

      test('shows the list that a command opens, which takes one press and no prompt', async () => {
        const { runtime, host, home } = laptop;
        unwrap(await runtime.prompt(host, agentId, '/model'));
        const list = await question();
        expect(list).toMatchObject({ kind: 'screen', text: 'Select model' });
        expect(list?.options.map(({ isCurrent }) => isCurrent)).toEqual([true, false, false]);
        expect(await runtime.prompt(host, agentId, 'Hello')).toMatchObject({
          problem: { kind: 'showing' },
        });
        const wanted = list?.options[2];
        const answer = { questionId: list?.id ?? '', key: wanted?.key ?? '' };
        const answers = [1, 2].map(() => runtime.answer(host, agentId, answer));
        expect((await Promise.all(answers)).map(({ ok }) => ok)).toEqual([true, false]);
        expect(await question()).toBeNull();
        if (tool !== 'claude') expect((await settings()).model).toContain('Small');
        // Claude can change it for this session only.
        expect(existsSync(join(home, 'default-model.txt'))).toBe(tool !== 'claude');
        await rm(join(home, 'default-model.txt'), { force: true });

        unwrap(await runtime.prompt(host, agentId, '/model'));
        expect((await question())?.options.map(({ isCurrent }) => isCurrent)).toEqual([
          ...[false, false, true],
        ]);
        // Somebody moves in the terminal at the same time.
        await type('\u001b[A', '\u001b[A');
        unwrap(await press('Middle'));
        if (tool !== 'claude') expect((await settings()).model).toContain('Middle');
        unwrap(await runtime.prompt(host, agentId, '/status'));
        expect((await question())?.text).toContain('Version: 0');
        unwrap(await press('Close'));
        expect(await question()).toBeNull();
      }, 60_000);

      test('tells what a command only writes', async () => {
        const said = unwrap(await laptop.runtime.prompt(laptop.host, agentId, '/rename Fix it'));
        // Claude keeps it in the conversation.
        expect(said).toBe(tool === 'claude' ? null : 'Named Fix it');
      }, 60_000);

      test('gets nothing while its box holds what somebody else typed, which stays there', async () => {
        const { runtime, host } = laptop;
        const before = await prompts();
        await type(...'Mine');
        const problem = { kind: 'has_text' } as const;
        expect(await runtime.prompt(host, agentId, 'Hello')).toMatchObject({ problem });
        expect(await runtime.steer(host, agentId, ['Hello'])).toEqual({
          ...{ taken: 0, problem },
        });
        await type('\r');
        await until(async () => (await prompts()).length > before.length);
        expect(await prompts()).toEqual([...before, 'Mine']);
      }, 60_000);

      test('reads what is sent in the middle of its work, each once and in order', async () => {
        const { runtime, host } = laptop;
        const before = (await prompts()).length;
        unwrap(await runtime.prompt(host, agentId, 'slow'));
        await sight(at('working'));
        expect(await runtime.prompt(host, agentId, 'later')).toMatchObject({
          problem: { kind: 'working' },
        });
        expect(await runtime.steer(host, agentId, ['first', 'second'])).toEqual({
          ...{ taken: 2, problem: null },
        });
        if (tool !== 'claude') unwrap(await runtime.interrupt(host, agentId));
        await until(async () => (await prompts()).length === before + 3);
        expect((await prompts()).slice(before)).toEqual(['slow', 'first', 'second']);
      }, 60_000);

      test('takes nothing that is sent now for an answer', async () => {
        const { runtime, host, folder } = laptop;
        await rm(join(folder, 'answer.txt'), { force: true });
        unwrap(await runtime.prompt(host, agentId, 'ask'));
        await sight(at('asking'));
        expect(await runtime.steer(host, agentId, ['1'])).toEqual({
          ...{ taken: 0, problem: { kind: 'asking' } },
        });
        expect(existsSync(join(folder, 'answer.txt'))).toBe(false);
        unwrap(await runtime.stop(host, agentId));
      }, 60_000);
    });
  }

  test('Claude does not get into the mode that never asks on the way to another', async () => {
    const { runtime, host, folder } = laptop;
    await mkdir(join(folder, '.claude'));
    const settings = { permissions: { defaultMode: 'bypassPermissions' } };
    await writeFile(join(folder, '.claude/settings.local.json'), JSON.stringify(settings));
    unwrap(await runtime.start(host, launch({ conversation: crypto.randomUUID(), prompt: 'Hi' })));
    await sight(does('waiting'));
    let seen = '';
    const size = { columns: 100, rows: 40 };
    const terminal = unwrap(
      await runtime.openTerminal(host, 'one', size, ({ text }) => {
        seen += text;
      }),
    );
    unwrap(await runtime.permit(host, 'one', 'plan'));
    for (const permissions of ['manual', 'auto'] as const) {
      expect(await runtime.permit(host, 'one', permissions)).toMatchObject({
        problem: { kind: 'passes_anything' },
      });
    }
    terminal.close();
    expect(seen).toContain('plan mode on');
    expect(seen).not.toContain('bypass');
    unwrap(await runtime.stop(host, 'one'));
    await rm(join(folder, '.claude'), { recursive: true });
  }, 60_000);

  test('what an earlier version of the hub started is ended by its conversation', async () => {
    const earlier = crypto.randomUUID();
    const words = ['sh', '-c', 'sleep 60; true', 'claude', '--session-id', earlier];
    const running = Bun.spawn(words, { stdio: ['ignore', 'ignore', 'ignore'] });
    unwrap(await laptop.runtime.endEarlier(laptop.machine, earlier));
    await running.exited;
    unwrap(await laptop.runtime.endEarlier(laptop.machine, earlier));
  }, 30_000);

  test('says what is missing on a machine', async () => {
    const { runtime, host, home } = laptop;
    const start = (more: Partial<AgentLaunch>) =>
      runtime.start(host, launch({ agentId: 'two', ...more }));
    expect(await start({ folder: '/nowhere' })).toMatchObject({
      problem: { kind: 'machine', problem: 'no_such_folder' },
    });
    await rm(join(home, '.local/bin/claude'));
    if (!Bun.which('claude', { PATH: '/usr/local/bin:/usr/bin:/bin' })) {
      expect(await start({})).toMatchObject({ problem: { kind: 'no_tool', tool: 'claude' } });
    }
    await rm(join(home, '.local/bin', agentProgram.program));
    laptop = { ...laptop, runtime: await laptop.restartHub() };
    expect(await laptop.runtime.start(host, launch({ agentId: 'two', tool: 'agy' }))).toMatchObject(
      { problem: { kind: 'no_runner' } },
    );
  }, 60_000);
});

function unwrap<Value>(result: AgentResult<Value>): Value {
  if (!result.ok) throw new Error(`It failed: ${Bun.inspect(result.problem)}`);
  return result.value;
}
