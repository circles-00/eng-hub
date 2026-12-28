import type { AgentTerminal, RunningCommand, TerminalScreen } from '@eng/core';
import { z } from 'zod';
import { asPaste, onlyScreen } from './clean-text';

const messageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('terminal.frame'),
    full: z.boolean(),
    width: z.number(),
    height: z.number(),
    bytes: z.string(),
  }),
  /** Someone else took it over, or the agent is gone. The program itself stays. */
  z.object({ type: z.literal('terminal.closed') }),
]);

/** Cursor keys whose wire bytes depend on DECCKM cursor-key mode, which frames do not report. */
const cursorKeys: Record<string, string> = {
  '\u001b[A': 'up',
  '\u001b[B': 'down',
  '\u001b[C': 'right',
  '\u001b[D': 'left',
  '\u001bOA': 'up',
  '\u001bOB': 'down',
  '\u001bOC': 'right',
  '\u001bOD': 'left',
};

/** Speaks the lines of JSON that a controlled terminal reads and writes. */
export function driveTerminal(
  running: RunningCommand,
  onScreen: (screen: TerminalScreen) => void,
  sendKey?: (key: string) => Promise<unknown>,
): { terminal: AgentTerminal; isAttached: Promise<boolean> } {
  const attached = Promise.withResolvers<boolean>();
  // One after the other, so that keys arrive in the order they were pressed.
  let written: Promise<void> = Promise.resolve();
  const send = (message: Record<string, unknown>) => {
    written = written
      .then(() => running.write(`${JSON.stringify(message)}\n`))
      // It has ended, which `closed` tells.
      .catch(() => running.stop());
  };

  const reading = (async () => {
    const decoder = new TextDecoder();
    let rest = '';
    for await (const chunk of running.output) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const message = messageSchema.safeParse(parseJson(line));
        if (!message.success) continue;
        if (message.data.type === 'terminal.closed') return;
        const { full, width, height, bytes } = message.data;
        const text = onlyScreen(Buffer.from(bytes, 'base64').toString('utf8'));
        attached.resolve(true);
        onScreen({ full, columns: width, rows: height, text });
      }
    }
  })();

  const closed = reading.finally(() => {
    attached.resolve(false);
    return running.stop();
  });
  const terminal: AgentTerminal = {
    resize: ({ columns, rows }) => send({ type: 'terminal.resize', cols: columns, rows }),
    press(keys) {
      const logical = cursorKeys[keys];
      if (logical && sendKey) {
        written = written
          .then(async () => {
            await sendKey(logical);
          })
          .catch(() => {});
        return;
      }
      send({ type: 'terminal.input', bytes: Buffer.from(keys, 'utf8').toString('base64') });
    },
    paste: (text) => send({ type: 'terminal.input', text: asPaste(text) }),
    scroll: (lines) =>
      send({
        type: 'terminal.scroll',
        direction: lines > 0 ? 'up' : 'down',
        lines: Math.abs(lines),
      }),
    closed,
    close: running.stop,
  };
  return { terminal, isAttached: attached.promise };
}

/** The program may also say in plain words why it can't attach. */
function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
