import {
  type ConversationItem,
  type ConversationOutput,
  conversationOutputSchema,
  conversationPath,
} from '@eng/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { keepSocket } from '../hub/keep-socket';

export interface Conversation {
  /** Undefined until the first ones arrive. */
  items: ConversationItem[] | undefined;
  /** How many came before these. */
  start: number;
  /** Why it can't be shown. */
  unreadable: string | undefined;
  /** False while what it shows may be old. */
  isLive: boolean;
}

const nothing: Conversation = { items: undefined, start: 0, unreadable: undefined, isLive: false };

export function takeOutput(before: Conversation, output: ConversationOutput): Conversation {
  if (output.type === 'waiting') return { ...before, isLive: false };
  if (output.type === 'unreadable') return { ...nothing, unreadable: output.message };
  const { start, items, replaces } = output;
  const known = before.items ?? [];
  const now = { unreadable: undefined, isLive: true };
  if (replaces === 'all') return { ...now, start, items };
  if (replaces === 'older') return { ...now, start, items: [...items, ...known] };
  return {
    ...now,
    start: before.start,
    items: [...known.slice(0, start - before.start), ...items],
  };
}

/** What is said in an agent, for as long as the page can be seen. */
export function useConversation(workspaceId: string, agentId: string) {
  const queryClient = useQueryClient();
  const [conversation, setConversation] = useState(nothing);
  const socket = useRef<ReturnType<typeof keepSocket>>(undefined);

  useEffect(() => {
    const address = conversationPath
      .replace(':workspaceId', encodeURIComponent(workspaceId))
      .replace(':agentId', encodeURIComponent(agentId));
    const opened = keepSocket(address, {
      onlyVisible: true,
      onOpen: () => {},
      onMessage(data) {
        const output = conversationOutputSchema.safeParse(data);
        if (output.success) setConversation((before) => takeOutput(before, output.data));
      },
      onLost: () => setConversation((before) => ({ ...before, isLive: false })),
      onSignedOut: () => void queryClient.invalidateQueries(),
    });
    socket.current = opened;
    return () => {
      opened.close();
      socket.current = undefined;
    };
  }, [workspaceId, agentId, queryClient]);

  const askOlder = useCallback(() => socket.current?.send({ type: 'older' }), []);
  return { ...conversation, askOlder };
}
