import type { AgentResult, AgentTerminal, TerminalScreen, TerminalSize } from '@eng/core';
import { z } from 'zod';
import { asPaste, screenFilter } from './clean-text';
import type { Connection } from './connection';

const attachMs = 10_000;
/** Lines from before that come with a whole screen, to scroll back in. */
const history = 2_000;

const attachedSchema = z.object({ channel: z.number() });

/** Shows a terminal, and lets go of it when it is closed. The program in it goes on. */
export async function openTerminal(
  connection: Connection,
  terminal: string,
  first: TerminalSize,
  onScreen: (screen: TerminalScreen) => void,
): Promise<AgentResult<AgentTerminal>> {
  const closed = Promise.withResolvers<void>();
  let channel: number | undefined;
  let isClosed = false;
  let attaching: Promise<unknown> = Promise.resolve();

  /** A program draws only what changed after a new size, so a whole screen takes a new start. */
  async function attach({ columns, rows }: TerminalSize): Promise<AgentResult<void>> {
    if (isClosed) return { ok: true, value: undefined };
    const attached = await connection.ask(
      'terminal.attach',
      { terminal, cols: columns, rows, history },
      attachMs,
    );
    if (!attached.ok) return attached;
    const before = channel;
    const { channel: opened } = attachedSchema.parse(attached.value);
    if (before !== undefined) connection.hangUp(before);
    if (isClosed) {
      connection.hangUp(opened);
      return { ok: true, value: undefined };
    }
    channel = opened;
    const decoder = new TextDecoder();
    const filter = screenFilter();
    let full = true;
    connection.listen(opened, (part) => {
      if ('ended' in part) {
        if (channel === opened) end();
        return;
      }
      const text = filter(decoder.decode(part.data, { stream: true }));
      if (text === '') return;
      onScreen({ full, columns, rows, text });
      full = false;
    });
    return { ok: true, value: undefined };
  }

  function end() {
    isClosed = true;
    closed.resolve();
  }

  function type(keys: string) {
    if (channel !== undefined) connection.type(channel, keys);
  }

  const attached = await attach(first);
  if (!attached.ok) return attached;
  return {
    ok: true,
    value: {
      resize(size) {
        attaching = attaching.then(async () => {
          if (!(await attach(size)).ok) end();
        });
      },
      press: type,
      paste: (text) => type(asPaste(text)),
      closed: closed.promise,
      close() {
        if (channel !== undefined && !isClosed) connection.hangUp(channel);
        end();
      },
    },
  };
}
