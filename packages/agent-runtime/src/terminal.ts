import type { AgentResult, AgentTerminal, TerminalScreen, TerminalSize } from '@eng/core';
import { z } from 'zod';
import { asPaste, screenFilter } from './clean-text';
import type { Connection } from './connection';

const attachMs = 10_000;
const drawnMs = 3_000;
const quietMs = 100;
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
      if (!('data' in part)) return;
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

/**
 * Shows one that was started without the hub, at the size that it has. Typing needs a line of its
 * own that sets a size, so that one takes over the same size, and opens with the first key.
 */
export async function watchTerminal(
  connection: Connection,
  terminal: string,
  onScreen: (screen: TerminalScreen) => void,
): Promise<AgentResult<AgentTerminal>> {
  const closed = Promise.withResolvers<void>();
  let watching: number | undefined;
  let size: TerminalSize | undefined;
  let typing: Promise<number | undefined> | undefined;
  let isClosed = false;

  async function attach(params: Record<string, unknown>): Promise<AgentResult<number>> {
    const attached = await connection.ask('terminal.attach', { terminal, ...params }, attachMs);
    if (!attached.ok) return attached;
    return { ok: true, value: attachedSchema.parse(attached.value).channel };
  }

  async function watch(): Promise<AgentResult<void>> {
    const looks = { observe: true, resize_notifications: true, cols: 80, rows: 24, history };
    const attached = await attach(looks);
    if (!attached.ok) return attached;
    const channel = attached.value;
    if (watching !== undefined) connection.hangUp(watching);
    watching = channel;
    if (isClosed) connection.hangUp(channel);
    const decoder = new TextDecoder();
    const filter = screenFilter();
    let full = true;
    connection.listen(channel, (part) => {
      if (channel !== watching) return;
      if ('ended' in part) return end();
      if ('columns' in part) {
        stopTyping();
        size = part;
        full = true;
        return;
      }
      const text = filter(decoder.decode(part.data, { stream: true }));
      if (text === '' || !size) return;
      onScreen({ full, ...size, text });
      full = false;
    });
    return { ok: true, value: undefined };
  }

  function stopTyping() {
    void typing?.then((channel) => channel !== undefined && connection.hangUp(channel));
    typing = undefined;
  }

  function end() {
    if (isClosed) return;
    isClosed = true;
    stopTyping();
    closed.resolve();
  }

  async function openTyping({ columns, rows }: TerminalSize): Promise<number | undefined> {
    const attached = await attach({ cols: columns, rows, history: 0 });
    if (!attached.ok) return undefined;
    connection.listen(attached.value, () => {});
    return attached.value;
  }

  async function type(keys: string) {
    if (!size || isClosed) return;
    typing ??= openTyping(size);
    const channel = await typing;
    if (channel === undefined) typing = undefined;
    else connection.type(channel, keys);
  }

  const watched = await watch();
  if (!watched.ok) return watched;
  return {
    ok: true,
    value: {
      /** It keeps its size, and only draws the whole screen again. */
      async resize() {
        if (!isClosed && !(await watch()).ok) end();
      },
      press: (keys) => void type(keys),
      paste: (text) => void type(asPaste(text)),
      closed: closed.promise,
      close() {
        if (watching !== undefined && !isClosed) connection.hangUp(watching);
        end();
      },
    },
  };
}

/** How the screen is drawn, with its colours. Only looks, so its size stays as it is. */
export async function readDrawnScreen(
  connection: Connection,
  terminal: string,
): Promise<AgentResult<string>> {
  const attached = await connection.ask(
    'terminal.attach',
    { terminal, observe: true, cols: 80, rows: 24, history: 0 },
    attachMs,
  );
  if (!attached.ok) return attached;
  const { channel } = attachedSchema.parse(attached.value);
  const decoder = new TextDecoder();
  const filter = screenFilter();
  let drawn = '';
  let heardAt: number | undefined;
  connection.listen(channel, (part) => {
    if (!('data' in part)) return;
    drawn += filter(decoder.decode(part.data, { stream: true }));
    heardAt = performance.now();
  });
  // Nothing tells where the first screen ends.
  const giveUpAt = performance.now() + drawnMs;
  while (performance.now() < Math.min(giveUpAt, (heardAt ?? Infinity) + quietMs)) {
    await Bun.sleep(quietMs / 4);
  }
  connection.hangUp(channel);
  return { ok: true, value: drawn };
}
