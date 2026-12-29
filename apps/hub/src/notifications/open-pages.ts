import { type NoticeEvent, showingSchema } from '@eng/contracts';
import type { OpenPages, SentNotification } from '@eng/core';
import type { SocketConnection, SocketUse } from '../live/live-sockets';

/**
 * The pages of the app that are open, of whichever workspace, and what the user sees of each.
 * `onOpened` gets a way to tell one page alone, once it has said what it shows.
 */
export function createOpenPages(onOpened: (tellPage: (event: NoticeEvent) => void) => void) {
  const pages = new Map<SocketConnection, string | null>();

  function send(event: NoticeEvent) {
    const message = JSON.stringify(event);
    for (const page of pages.keys()) page.send(message);
  }

  return {
    isShown: (url: string) => [...pages.values()].includes(url),
    tell: (notice: SentNotification) => send({ type: 'notice', notice, isNews: true }),
    send,
    hasAny: () => pages.size > 0,
    use(): SocketUse {
      let page: SocketConnection | undefined;
      return {
        open(connection) {
          page = connection;
        },
        message(text) {
          const showing = showingSchema.safeParse(parse(text));
          if (!page || !showing.success) return;
          const connection = page;
          const isFirst = !pages.has(connection);
          pages.set(connection, showing.data.path);
          if (!isFirst) return;
          onOpened((event) => {
            if (pages.has(connection)) connection.send(JSON.stringify(event));
          });
        },
        drained() {},
        close() {
          if (page) pages.delete(page);
          page = undefined;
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
