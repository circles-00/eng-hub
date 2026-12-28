import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Programs called `claude`, `codex` and `agy` that draw the same kinds of screens as these, tell
 * how they are and keep conversations in the same way, for tests of what keeps agents running.
 * They need no account. Prompts that hold these words make them do things:
 *
 * - `ask`: it asks for permission, and adds what was pressed to `answer.txt`.
 * - `ask twice`: it asks the same again at once. Only Claude counts that as another turn.
 * - `stuck` in front: Enter does not send it.
 * - `slow`: it works until Escape is pressed.
 * - `unknown screen`: it shows something that is no prompt.
 * - `colours`: it writes colours, a title, a link and to the clipboard.
 *
 * As in the real ones, Enter chooses from the list that `@` opens, a key that comes when nothing is
 * asked is typed, `/clear` begins another conversation, and in Claude and Codex a `!` in front
 * makes the rest a shell command. Those are noted in `shell.txt`.
 *
 * Codex has the servers in `codex-servers.json` in the home folder.
 */
export async function installStandInTools(home: string): Promise<void> {
  const folder = join(home, '.local/bin');
  await mkdir(folder, { recursive: true });
  for (const tool of ['claude', 'codex', 'agy']) {
    const file = join(folder, tool);
    await writeFile(file, `#!${process.execPath}\n(${standIn.toString()})();\n`);
    await chmod(file, 0o755);
  }
}

/** Runs on its own, so it uses nothing from outside. */
async function standIn() {
  const {
    appendFileSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    utimesSync,
    writeFileSync,
  } = await import('node:fs');
  const { createInterface } = await import('node:readline');
  const home = process.env.HOME ?? '';
  const tool = process.argv[1]?.split('/').at(-1) ?? '';
  const args = process.argv.slice(2);
  const optionOf = (name: string) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const claudeFolder = process.env.CLAUDE_CONFIG_DIR ?? `${home}/.claude`;
  const kept = `${home}/conversations`;
  const conversations = tool === 'claude' ? `${claudeFolder}/projects/x` : kept;
  mkdirSync(conversations, { recursive: true });
  const fileOf = (id: string) => `${conversations}/${id}.jsonl`;
  const said = (id: string): { by: string; text: string }[] =>
    readFileSync(fileOf(id), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

  if (args.includes('mcp')) {
    const own = `${home}/codex-servers.json`;
    const servers = existsSync(own) ? JSON.parse(readFileSync(own, 'utf8')) : [];
    const given = args.find((arg) => arg.startsWith('mcp_servers=')) ?? '';
    const answer = servers.map((server: { name: string }) => ({
      ...server,
      enabled: !given.includes(`${JSON.stringify(server.name)}={`),
    }));
    process.stdout.write(JSON.stringify(answer));
    return;
  }

  if (args[0] === 'app-server' || args[0] === 'acp') {
    const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params = {} } = JSON.parse(line);
      if (id === undefined) return;
      const wanted = params.threadId ?? params.sessionId;
      if (wanted && !existsSync(fileOf(wanted))) {
        send({ id, error: { message: `thread not loaded: ${wanted}` } });
        return;
      }
      if (method === 'thread/turns/list') {
        const items = said(wanted).map(({ by, text }, at) =>
          by === 'user'
            ? { type: 'userMessage', id: `${at}`, content: [{ type: 'text', text }] }
            : { type: 'agentMessage', id: `${at}`, text },
        );
        send({ id, result: { data: [{ id: 'turn', status: 'completed', items }] } });
        return;
      }
      if (method === 'session/load') {
        for (const [at, { by, text }] of said(wanted).entries()) {
          const sessionUpdate = by === 'user' ? 'user_message_chunk' : 'agent_message_chunk';
          const update = { sessionUpdate, messageId: `${at}`, content: { type: 'text', text } };
          send({ method: 'session/update', params: { update } });
        }
      }
      send({ id, result: {} });
    });
    return;
  }

  const resumed =
    args.includes('--resume') || args[0] === 'resume' || args.includes('--conversation');
  let id =
    optionOf('--resume') ??
    optionOf('--session-id') ??
    optionOf('--conversation') ??
    (args[0] === 'resume' ? args.at(-1) : undefined) ??
    crypto.randomUUID();
  if (resumed && !existsSync(fileOf(id))) throw new Error('No conversation found');
  /** Claude keeps the names of those before, and Codex their locks for a while. */
  function open(before?: string) {
    if (tool === 'claude') {
      mkdirSync(`${claudeFolder}/sessions`, { recursive: true });
      const formerNames = before ? [{ name: 'Before', sessionId: before }] : undefined;
      writeFileSync(
        `${claudeFolder}/sessions/${process.pid}.json`,
        JSON.stringify({ pid: process.pid, sessionId: id, formerNames }),
      );
      return;
    }
    const locks = `${home}/${tool === 'codex' ? 'thread-writer-locks' : 'presence'}`;
    mkdirSync(locks, { recursive: true });
    if (before) utimesSync(`${locks}/${before}.lock`, new Date(), new Date(Date.now() - 60_000));
    // It stays open, and that says which conversation this is.
    openSync(`${locks}/${id}.lock`, 'w');
  }
  open();
  appendFileSync(
    `${home}/${tool}-runs.jsonl`,
    `${JSON.stringify({ args, cwd: process.cwd(), config: process.env.CLAUDE_CONFIG_DIR ?? null })}\n`,
  );
  const note = (by: 'user' | 'assistant', text: string) => {
    const content = [{ type: 'text', text }];
    const record =
      tool === 'claude'
        ? { type: by, uuid: crypto.randomUUID(), message: { content } }
        : { by, text };
    appendFileSync(fileOf(id), `${JSON.stringify(record)}\n`);
  };

  const out = (text: string) => process.stdout.write(text);
  const line = '─'.repeat(40);
  const history: string[] = resumed ? ['● Continued'] : [];
  let state: 'waiting' | 'working' | 'asking' | 'unknown' = 'waiting';
  let input = '';
  let isShell = false;
  let questions = 0;
  const offers = () => /(^|\s)@\S*$/.test(input);

  function draw() {
    out('\u001b[2J\u001b[H');
    const titles = { waiting: '✳', working: '◑', asking: '✳', unknown: '' };
    out(`\u001b]0;${titles[state]} Stand-in task\u0007`);
    const states = { waiting: 'idle', working: 'working', asking: 'blocked', unknown: 'error' };
    out(`\u001b]7501;state=${states[state]}\u001b\\`);
    const sign = isShell ? '!' : ({ codex: '›', agy: '>' }[tool] ?? '❯');
    const typed = `${sign} ${input.replaceAll('\n', '\r\n  ')}`;
    const box =
      tool === 'codex'
        ? [typed, '', '  GPT-0 stand-in']
        : [line, typed, line, '  ⏸ manual mode on', ...(offers() ? ['  + notes.txt'] : [])];
    const question = [
      ...[line, ' Bash command', '', ' touch answer.txt', '', ' Do you want to proceed?'],
      ...[' ❯ 1. Yes', '   2. No', '', ' esc to cancel'],
    ];
    const parts = {
      waiting: box,
      working: ['✶ Thinking… (esc to interrupt)', '', ...box],
      asking: question,
      unknown: ['Pick a theme'],
    };
    out([...history.slice(-200), '', ...parts[state]].join('\r\n'));
  }

  function submit(text: string) {
    history.push(...text.split('\n').map((each, index) => `${index === 0 ? '❯' : ' '} ${each}`));
    note('user', text);
    if (text.includes('colours')) {
      history.push(
        '\u001b[31mred\u001b[0m \u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007',
      );
      out('\u001b]52;c;ZXZpbA==\u0007');
    }
    state = 'working';
    draw();
    if (text.includes('slow')) return;
    setTimeout(() => {
      state = text.includes('ask')
        ? 'asking'
        : text.includes('unknown screen')
          ? 'unknown'
          : 'waiting';
      questions = text.includes('ask twice') ? 2 : 1;
      if (state === 'waiting') {
        history.push('● Done');
        note('assistant', 'Done');
      }
      draw();
    }, 1_500);
  }

  function answer(key: string) {
    appendFileSync('answer.txt', key);
    questions -= 1;
    if (tool === 'codex') history.push('✔ You approved codex to run touch answer.txt this time');
    else history.push(`● Answered ${key}`);
    if (questions > 0 && tool === 'codex') return;
    state = 'working';
    setTimeout(
      () => {
        state = questions > 0 ? 'asking' : 'waiting';
        draw();
      },
      questions > 0 ? 20 : 1_000,
    );
  }

  function enter() {
    if (input.startsWith('stuck')) return;
    if (offers()) {
      input += ' ';
      return;
    }
    const text = input.trim();
    input = '';
    if (isShell) {
      appendFileSync('shell.txt', `${text}\n`);
      isShell = false;
    } else if (text === '/exit') process.exit(0);
    else if (text === '/clear') {
      const before = id;
      id = crypto.randomUUID();
      history.length = 0;
      open(before);
    } else if (text) submit(text);
  }

  function type(text: string) {
    if (input === '' && text.startsWith('!') && tool !== 'agy') {
      isShell = true;
      input = text.slice(1);
    } else input += text;
  }

  function press(key: string) {
    if (state === 'asking' && (key === '1' || key === '2')) answer(key);
    else if (key === '\u001b') state = 'waiting';
    else if (key === '\u0003') process.exit(0);
    else if (key === '\r') enter();
    else if (key === '\u007f') {
      if (input === '') isShell = false;
      input = input.slice(0, -1);
    } else type(key);
    draw();
  }

  process.stdin.setRawMode(true);
  out('\u001b[?2004h');
  process.stdout.on('resize', draw);
  draw();
  const prompt =
    optionOf('--prompt-interactive') ??
    (args.includes('--') && args[0] !== 'resume' ? args.at(-1) : undefined);
  if (prompt) setTimeout(() => submit(prompt), 300);
  let pasted: string | undefined;
  process.stdin.on('data', (chunk: Buffer) => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that is how pastes are marked.
    for (const part of chunk.toString().split(/(\u001b\[20[01]~)/)) {
      if (part === '\u001b[200~') pasted = '';
      else if (part === '\u001b[201~') {
        type((pasted ?? '').replaceAll('\r', '\n'));
        pasted = undefined;
        draw();
      } else if (pasted !== undefined) pasted += part;
      else for (const key of part) press(key);
    }
  });
}
