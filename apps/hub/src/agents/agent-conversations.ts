import {
  type ConversationItem,
  type ConversationOutput,
  conversationInputSchema,
} from '@eng/contracts';
import type { Agents, ConversationSighting, WorkspaceContext } from '@eng/core';
import type { SocketConnection, SocketUse } from '../live/live-sockets';
import { parseJson } from './shown-terminals';

/** A long conversation comes in parts, the latest first. */
const partSize = 60;
const notFound =
  'The hub does not find the conversation of this session. Its terminal shows it, and works as usual.';
const notReadable =
  'The hub can not read this conversation. The terminal shows it, and works as usual.';

/** Shows a page what is said in an agent, and sends only what is new. */
export function createAgentConversations(agents: Agents) {
  /** `from` is the first item that the page had before. It gets all from there on. */
  function use(workspace: WorkspaceContext, agentId: string, from?: string): SocketUse {
    let items: readonly ConversationItem[] | undefined;
    /** The first item that the page has. */
    let start = 0;
    let last: string | undefined;
    let lastDetails: string | undefined;
    let stop = () => {};

    function see(
      { send }: SocketConnection,
      sighting: ConversationSighting | undefined,
      isMissing: boolean,
    ) {
      const tell = (output: ConversationOutput) => {
        const text = JSON.stringify(output);
        if (text !== last) send(text);
        last = text;
      };
      const tellDetails = (output: Extract<ConversationOutput, { type: 'details' }>) => {
        const text = JSON.stringify(output);
        if (text !== lastDetails) send(text);
        lastDetails = text;
      };
      if (!sighting?.ok) {
        const message = isMissing
          ? notFound
          : sighting?.problem.kind === 'unreadable'
            ? notReadable
            : undefined;
        // What was read stays on the page, and what comes next still adds to it.
        if (message === undefined) return tell({ type: 'waiting', isAway: sighting !== undefined });
        items = undefined;
        lastDetails = undefined;
        return tell({ type: 'unreadable', message });
      }
      const before = items;
      items = sighting.items;
      const isSame = before?.[start]?.id === items[start]?.id;
      if (!before || !isSame) {
        const known = before ? -1 : items.findIndex(({ id }) => id === from);
        start = known < 0 ? Math.max(0, items.length - partSize) : known;
        tell({ type: 'items', start, items: items.slice(start), replaces: 'all' });
      } else {
        let first = start;
        while (first < items.length && Bun.deepEquals(items[first], before[first])) first += 1;
        tell({ type: 'items', start: first, items: items.slice(first), replaces: 'end' });
      }
      if (sighting.details) {
        tellDetails({ type: 'details', details: sighting.details });
      }
    }

    let page: SocketConnection | undefined;
    let stopLooking = () => {};
    return {
      open(connection) {
        page = connection;
        stopLooking = agents.look(workspace, agentId);
        stop = agents.follow(workspace, agentId, (sighting, isMissing) =>
          see(connection, sighting, isMissing),
        );
      },
      message(text) {
        if (!conversationInputSchema.safeParse(parseJson(text)).success || !items || start === 0) {
          return;
        }
        const end = start;
        start = Math.max(0, start - partSize);
        const older = items.slice(start, end);
        page?.send(
          JSON.stringify({
            type: 'items',
            start,
            items: older,
            replaces: 'older',
          } satisfies ConversationOutput),
        );
      },
      drained: () => {},
      close() {
        stop();
        stopLooking();
      },
    };
  }

  return { use };
}

export type AgentConversations = ReturnType<typeof createAgentConversations>;
