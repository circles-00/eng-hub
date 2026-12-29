import { type NoticeEvent, showingSchema } from '@eng/contracts';
import type { OpenPages, SentNotification } from '@eng/core';
import type { SocketConnection, SocketUse } from '../live/live-sockets';

/** The pages of the app that are open, of whichever workspace, and what the user sees of each. */
export function createOpenPages() {
  const pages = new Map<SocketConnection, string | null>();
  /** What needed an answer when the pages were told. */
  const waiting = new Set<string>();

  function send(event: NoticeEvent) {
    const message = JSON.stringify(event);
    for (const page of pages.keys()) page.send(message);
  }

  return {
    isShown: (url: string) => [...pages.values()].includes(url),
    tell(message: SentNotification) {
      if (message.kind === 'agent_needs_you') waiting.add(message.tag);
      else waiting.delete(message.tag);
      send({ type: 'notice', notice: message });
    },
    settle(tag: string) {
      if (waiting.delete(tag)) send({ type: 'settled', tag });
    },
    use(): SocketUse {
      let page: SocketConnection | undefined;
      return {
        open(connection) {
          page = connection;
          pages.set(page, null);
        },
        message(text) {
          const showing = showingSchema.safeParse(parse(text));
          if (page && showing.success) pages.set(page, showing.data.path);
        },
        drained() {},
        close() {
          if (page) pages.delete(page);
        },
      };
    },
  } satisfies OpenPages & Record<string, unknown>;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
