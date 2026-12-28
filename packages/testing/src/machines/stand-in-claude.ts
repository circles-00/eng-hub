import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * A program called `claude` that draws the same screens as Claude Code, for tests of what keeps
 * agents running. It needs no account. Prompts that hold these words make it do things:
 *
 * - `ask`: it asks for permission, and writes `answer.txt` with what was pressed.
 * - `slow`: it works until Escape is pressed.
 * - `unknown screen`: it shows something that is no prompt.
 * - `colours`: it writes colours, a title, a link and to the clipboard.
 */
export async function installStandInClaude(home: string): Promise<void> {
  const file = join(home, '.local/bin/claude');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `#!${process.execPath}\n(${standIn.toString()})();\n`);
  await chmod(file, 0o755);
}

/** Runs on its own, so it uses nothing from outside. */
async function standIn() {
  const { appendFileSync, existsSync, mkdirSync } = await import('node:fs');
  const args = process.argv.slice(2);
  const optionOf = (name: string) => args[args.indexOf(name) + 1];
  const resumed = args.includes('--resume');
  const id = resumed ? optionOf('--resume') : optionOf('--session-id');
  const conversations = `${process.env.CLAUDE_CONFIG_DIR ?? `${process.env.HOME}/.claude`}/projects/x`;
  const file = `${conversations}/${id}.jsonl`;
  if (resumed && !existsSync(file)) throw new Error('No conversation found');
  mkdirSync(conversations, { recursive: true });
  appendFileSync(
    `${process.env.HOME}/claude-runs.jsonl`,
    `${JSON.stringify({ args, cwd: process.cwd(), config: process.env.CLAUDE_CONFIG_DIR ?? null })}\n`,
  );

  const out = (text: string) => process.stdout.write(text);
  const line = '─'.repeat(40);
  const history: string[] = resumed ? ['● Continued'] : [];
  let state: 'waiting' | 'working' | 'asking' | 'unknown' = 'waiting';
  let input = '';

  function draw() {
    out('\u001b[2J\u001b[H');
    const titles = { waiting: '✳', working: '◑', asking: '✳', unknown: '' };
    out(`\u001b]0;${titles[state]} Stand-in task\u0007`);
    const box = [line, `❯ ${input}`, line, '  ⏸ manual mode on'];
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
    appendFileSync(file, `${JSON.stringify(text)}\n`);
    if (text.includes('colours')) {
      history.push(
        '\u001b[31mred\u001b[0m \u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007',
      );
      out('\u001b]52;c;ZXZpbA==\u0007');
    }
    if (text.includes('many lines'))
      for (let at = 1; at <= 300; at += 1) history.push(`line ${at}`);
    state = 'working';
    draw();
    if (text.includes('slow')) return;
    setTimeout(() => {
      state = text.includes('ask')
        ? 'asking'
        : text.includes('unknown screen')
          ? 'unknown'
          : 'waiting';
      if (state === 'waiting') history.push('● Done');
      draw();
    }, 1_500);
  }

  function press(key: string) {
    if (state === 'asking' && (key === '1' || key === '2')) {
      appendFileSync('answer.txt', key);
      history.push(`● Answered ${key}`);
      state = 'working';
      setTimeout(() => {
        state = 'waiting';
        draw();
      }, 1_000);
    } else if (key === '\u001b') state = 'waiting';
    else if (key === '\u0003') process.exit(0);
    else if (key === '\r') {
      const text = input;
      input = '';
      if (text === '/exit') process.exit(0);
      if (text) return submit(text);
    } else if (key === '\u007f') input = input.slice(0, -1);
    else input += key;
    draw();
  }

  process.stdin.setRawMode(true);
  out('\u001b[?2004h');
  process.stdout.on('resize', draw);
  draw();
  const prompt = args.includes('--') ? args.at(-1) : undefined;
  if (prompt) setTimeout(() => submit(prompt), 300);
  let pasted: string | undefined;
  process.stdin.on('data', (chunk: Buffer) => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that is how pastes are marked.
    for (const part of chunk.toString().split(/(\u001b\[20[01]~)/)) {
      if (part === '\u001b[200~') pasted = '';
      else if (part === '\u001b[201~') {
        input += (pasted ?? '').replaceAll('\r', '\n');
        pasted = undefined;
        draw();
      } else if (pasted !== undefined) pasted += part;
      else for (const key of part) press(key);
    }
  });
}
