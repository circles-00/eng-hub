import {
  type ConversationItem,
  type ConversationOutput,
  conversationOutputSchema,
  conversationPath,
  type SessionDetails,
} from '@eng/contracts';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { keepSocket } from '../hub/keep-socket';

export interface Conversation {
  /** Undefined until the first ones arrive. */
  items: ConversationItem[] | undefined;
  /** Live session details: background shells, subagents, turn time, tokens and context. */
  details: SessionDetails | undefined;
  /** How many came before these. */
  start: number;
  /** Why it can't be shown. */
  unreadable: string | undefined;
  /** False while what it shows may be old. */
  isLive: boolean;
  /** The hub says that its machine does not answer. */
  isAway: boolean;
}

const nothing: Conversation = {
  ...{ items: undefined, details: undefined, start: 0, unreadable: undefined },
  ...{ isLive: false, isAway: false },
};

export function takeOutput(before: Conversation, output: ConversationOutput): Conversation {
  if (output.type === 'waiting') {
    const { isAway } = output;
    return { ...before, items: before.items ?? (isAway ? undefined : []), isLive: false, isAway };
  }
  if (output.type === 'unreadable') return { ...nothing, unreadable: output.message };
  if (output.type === 'details') {
    return { ...before, details: output.details };
  }
  const { start, items, replaces } = output;
  const known = before.items ?? [];
  const now = { details: before.details, unreadable: undefined, isLive: true, isAway: false };
  if (replaces === 'all') return { ...now, start, items };
  if (replaces === 'older') return { ...now, start, items: [...items, ...known] };
  return {
    ...now,
    start: before.start,
    items: [...known.slice(0, start - before.start), ...items],
  };
}

/**
 * What is said in an agent, for as long as the page can be seen. What was read before is there at
 * once, and is brought up to date.
 */
export function useConversation(workspaceId: string, agentId: string) {
  const queryClient = useQueryClient();
  const socket = useRef<ReturnType<typeof keepSocket>>(undefined);
  const { data: conversation = nothing } = useQuery<Conversation>({
    queryKey: keyOf(workspaceId, agentId),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  });

  useEffect(() => {
    const key = keyOf(workspaceId, agentId);
    const now = () => queryClient.getQueryData<Conversation>(key) ?? nothing;
    const change = (next: Conversation) => queryClient.setQueryData<Conversation>(key, next);
    const address = conversationPath
      .replace(':workspaceId', encodeURIComponent(workspaceId))
      .replace(':agentId', encodeURIComponent(agentId));
    const onLost = () => void change({ ...now(), isLive: false });
    const opened = keepSocket(
      () => `${address}?from=${encodeURIComponent(now().items?.[0]?.id ?? '')}`,
      {
        onlyVisible: true,
        onOpen: () => {},
        onMessage(data) {
          const output = conversationOutputSchema.safeParse(data);
          if (output.success) change(takeOutput(now(), output.data));
        },
        onLost,
        onSignedOut: () => void queryClient.invalidateQueries(),
      },
    );
    socket.current = opened;
    return () => {
      opened.close();
      onLost();
      socket.current = undefined;
    };
  }, [workspaceId, agentId, queryClient]);

  const askOlder = useCallback(() => socket.current?.send({ type: 'older' }), []);
  const tryAgain = useCallback(() => {
    queryClient.setQueryData<Conversation>(keyOf(workspaceId, agentId), nothing);
    socket.current?.reopen();
  }, [workspaceId, agentId, queryClient]);
  return { ...conversation, askOlder, tryAgain };
}

const keyOf = (workspaceId: string, agentId: string) => [
  conversationPath,
  { workspaceId, agentId },
];
