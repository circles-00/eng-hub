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
 * While they work, Enter keeps what was typed for later in Claude and `agy`, and Codex reads it at
 * once. Ctrl+Enter makes Claude leave what it is at and read all that waits, and Alt+M makes `agy`
 * read it as one. Shift+Tab goes through the modes of both. `/model` opens a list, in which Enter
 * also changes the default, noted in `default-model.txt` in the home folder. `/permissions` opens
 * one in Codex, `/status` opens something to read, and `/rename` only writes a line.
 * A file `untrusted` in the folder makes them ask first whether to trust it.
 *
 * As in the real ones, Enter chooses from the list that `@` opens, a key that comes when nothing is
 * asked is typed, `/clear` begins another conversation, and in Claude and Codex a `!` in front
 * makes the rest a shell command. Those are noted in `shell.txt`. The empty box of these two shows
 * a faint hint. A folder whose settings name `bypassPermissions` gives Claude that mode too.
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
    for (const [, name] of given.matchAll(/"([^"]+)"=\{url="[^"]*",http_headers_helper=/g)) {
      answer.push({ name, enabled: true, transport: { type: 'streamable_http' } });
    }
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
  /** What was typed while it worked. */
  const queue: string[] = [];
  let turn = 0;
  const pointer = { codex: '›', agy: '>' }[tool] ?? '❯';
  const own = '.claude/settings.local.json';
  const isFree = existsSync(own) && readFileSync(own, 'utf8').includes('"bypassPermissions"');
  const modes = {
    claude: [
      ...['manual', 'accept edits', 'plan'],
      ...(isFree ? ['bypass permissions'] : []),
      'auto',
    ],
    codex: ['Ask for approval', 'Approve for me', 'Full Access', 'Read Only'],
    agy: ['', 'accept-edits', 'auto', 'plan'],
  }[tool] ?? [''];
  const startsAs = {
    claude: optionOf('--permission-mode')?.replace('acceptEdits', 'accept edits'),
    codex: optionOf('-s') === 'read-only' ? 'Read Only' : 'Ask for approval',
    agy: JSON.parse(optionOf('--settings') ?? '{}').agentMode,
  }[tool];
  let mode = Math.max(0, modes.indexOf(startsAs ?? ''));
  const models = ['Large', 'Middle', 'Small'];
  let model = 0;
  interface Opened {
    text: string[];
    options: string[];
    at: number;
    isNumbered: boolean;
    hints: string;
    take: (at: number, key: string) => void;
    isAsked?: boolean;
  }
  let opened: Opened | undefined;
  let input = '';
  let isShell = false;
  let questions = 0;
  const offers = () => /(^|\s)@\S*$/.test(input);

  function draw() {
    out('\u001b[2J\u001b[H');
    const titles = { waiting: '✳', working: '◑', asking: '✳', unknown: '' };
    out(`\u001b]0;${titles[state]} Stand-in task\u0007`);
    const isBlocked = opened?.isAsked && tool !== 'codex';
    const states = {
      waiting: isBlocked ? 'blocked' : 'idle',
      working: 'working',
      asking: 'blocked',
      unknown: 'error',
    };
    out(`\u001b]7501;state=${states[state]}\u001b\\`);
    const sign = isShell ? '!' : pointer;
    const hint = { claude: 'Try "fix the tests"', codex: 'Ask Codex to do anything' }[tool];
    const isEmpty = input === '' && !isShell && hint;
    const typed = `${sign} ${isEmpty ? `\u001b[2m${hint}\u001b[0m` : input.replaceAll('\n', '\r\n  ')}`;
    const status = [modes[mode], `Gemini ${models[model]}`].filter(Boolean).join(' · ');
    const box =
      tool === 'codex'
        ? [typed, '', `  GPT-0 ${models[model]} · /home/sam`]
        : [
            ...[line, typed, line],
            ...(tool === 'claude' && opened === undefined ? [`  ⏸ ${modes[mode]} mode on`] : []),
            ...(offers() ? ['  + notes.txt'] : []),
          ];
    const foot = tool === 'agy' ? [`? for shortcuts${' '.repeat(35)}${status}`] : [];
    const sent = { codex: '•', agy: '▸' }[tool] ?? '❯';
    const waits = queue.flatMap((text) => [
      `  ${sent} ${text}`,
      tool === 'claude'
        ? '    ⎿ Queued · ctrl+enter to send now'
        : '    (alt+m to send immediately)',
    ]);
    const dialog = opened && [
      ...(tool === 'codex' ? [] : [line]),
      ...opened.text.map((each) => (tool === 'agy' ? each : `  ${each}`)),
      '',
      ...opened.options.map((option, at) => {
        const mark = at === opened?.at ? pointer : ' ';
        return `${tool === 'claude' ? '  ' : ''}${mark} ${opened?.isNumbered ? `${at + 1}. ` : ''}${option}`;
      }),
      '',
      `  ${opened.hints}`,
    ];
    const question = [
      ...[line, ' Bash command', '', ' touch answer.txt', '', ' Do you want to proceed?'],
      ...[' ❯ 1. Yes', '   2. No', '', ' esc to cancel'],
    ];
    const parts = {
      waiting: [...(dialog ? [...(tool === 'agy' ? box : []), ...dialog] : box), ...foot],
      working: [...waits, '✶ Thinking… (esc to interrupt)', '', ...box, ...foot],
      asking: question,
      unknown: ['Pick a theme'],
    };
    out([...history.slice(-200), '', ...parts[state]].join('\r\n'));
  }

  function submit(text: string) {
    if (tool === 'codex') history.push('');
    history.push(
      ...text.split('\n').map((each, index) => `${index === 0 ? pointer : ' '} ${each}`),
    );
    note('user', text);
    if (text.includes('colours')) {
      history.push(
        '\u001b[31mred\u001b[0m \u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007',
      );
      out('\u001b]52;c;ZXZpbA==\u0007');
    }
    state = 'working';
    turn += 1;
    const own = turn;
    draw();
    if (text.includes('slow')) return;
    setTimeout(() => {
      if (own !== turn) return;
      state = text.includes('ask')
        ? 'asking'
        : text.includes('unknown screen')
          ? 'unknown'
          : 'waiting';
      questions = text.includes('ask twice') ? 2 : 1;
      if (state === 'waiting') {
        history.push('● Done');
        note('assistant', 'Done');
        next();
      }
      draw();
    }, 1_500);
  }

  /** What was kept while it worked. `agy` makes one of all that it has. */
  function next() {
    if (queue.length === 0) return;
    const texts = tool === 'agy' ? [queue.splice(0).join('\n')] : queue.splice(0, 1);
    for (const text of texts) submit(text);
  }

  /** It reads this in the middle of its work, and goes on. */
  function steer(text: string) {
    history.push(`${pointer} ${text}`);
    note('user', text);
  }

  function openList(text: string[], options: string[], more: Partial<Opened>) {
    const hints = {
      codex: 'enter select · esc back',
      agy: 'Keyboard: ↑/↓ Navigate  enter Select  esc Go Back',
    };
    opened = {
      ...{ text, options, at: 0, isNumbered: tool !== 'agy', take: () => {} },
      hints: hints[tool as 'agy'] ?? '↑/↓ to navigate · enter to select · esc to cancel',
      ...more,
    };
  }

  const say = (text: string) => {
    history.push(...(tool === 'codex' ? ['', `• ${text}`] : [`  ⎿  ${text}`]));
    if (tool !== 'claude') return;
    const content = `<local-command-stdout>${text}</local-command-stdout>`;
    const record = { type: 'user', uuid: crypto.randomUUID(), message: { content } };
    appendFileSync(fileOf(id), `${JSON.stringify(record)}\n`);
  };

  /** False when it is a prompt. */
  function command(text: string): boolean {
    const [name = '', ...rest] = text.split(' ');
    const isCurrent = (is: boolean) => (is ? (tool === 'claude' ? ' ✔' : ' (current)') : '');
    if (name === '/model') {
      openList(
        ['Select model'],
        models.map((each, at) => `${each}${isCurrent(at === model)}    For ${each} tasks`),
        {
          at: model,
          ...(tool === 'claude' && {
            hints: '↑/↓ to navigate · s to use this session only · enter to save · esc to cancel',
          }),
          take(at, key) {
            model = at;
            if (key !== 's') writeFileSync(`${home}/default-model.txt`, models[at] ?? '');
            say(`Set model to ${models[at]}`);
          },
        },
      );
    } else if (name === '/permissions' && tool === 'codex') {
      openList(
        ['Update Model Permissions'],
        modes.map((each, at) => `${each}${isCurrent(at === mode)}  What it may do`),
        {
          at: mode,
          take(at) {
            mode = at;
            say(`Permission selection requested: ${modes[at]}`);
          },
        },
      );
    } else if (name === '/status') {
      const hints = { codex: 'esc close', agy: 'Keyboard: ↑/↓ Scroll  esc Close' };
      openList(['Status', '', 'Version: 0'], [], { hints: hints[tool as 'agy'] ?? 'esc to close' });
    } else if (name === '/rename') {
      history.push(`${pointer} ${text}`);
      say(`Named ${rest.join(' ')}`);
    } else return false;
    return true;
  }

  function pressOpened(key: string, { options, at, take, isAsked }: Opened) {
    if (key === '\u001b[A') opened = opened && { ...opened, at: Math.max(0, at - 1) };
    else if (key === '\u001b[B') {
      opened = opened && { ...opened, at: Math.min(options.length - 1, at + 1) };
    } else if (key === '\u001b') {
      if (isAsked) process.exit(0);
      opened = undefined;
    } else if (options.length > 0 && (key === '\r' || (key === 's' && tool === 'claude'))) {
      opened = undefined;
      take(at, key);
    }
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
        if (state === 'waiting') next();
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
    } else if (!text || command(text)) return;
    else if (state !== 'working') submit(text);
    else if (tool === 'codex') steer(text);
    else queue.push(text);
  }

  function type(text: string) {
    if (input === '' && text.startsWith('!') && tool !== 'agy') {
      isShell = true;
      input = text.slice(1);
    } else input += text;
  }

  function press(key: string) {
    if (state === 'asking' && (key === '1' || key === '2')) answer(key);
    else if (opened) pressOpened(key, opened);
    else if (key === '\u001b[Z' && tool !== 'codex') mode = (mode + 1) % modes.length;
    else if (key === '\u001b[27;5;13~' || key === '\u001bm') {
      if (state !== 'working' || queue.length === 0) return;
      if (tool === 'agy') steer(queue.splice(0).join('\n'));
      else next();
    } else if (key === '\u001b') {
      state = 'waiting';
      turn += 1;
      next();
    } else if (key.startsWith('\u001b')) return;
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
  const begin = () => prompt && setTimeout(() => submit(prompt), 300);
  if (existsSync('untrusted') && !resumed) {
    const [no, yes] = ['No, exit', 'Yes, I trust this folder'];
    openList(
      ['Do you trust the files in this folder?'],
      tool === 'claude' ? [no, yes] : [yes, no],
      {
        isAsked: true,
        isNumbered: tool === 'codex',
        take(at) {
          if ((at === 1) !== (tool === 'claude')) process.exit(0);
          begin();
        },
      },
    );
    draw();
  } else begin();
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
      // biome-ignore lint/suspicious/noControlCharactersInRegex: that is how keys are sent.
      else for (const key of part.match(/\u001b(\[[\d;]*[A-Za-z~]|m)|[\s\S]/gu) ?? []) press(key);
    }
  });
}
