import type { ConversationItem } from '@eng/contracts';
import { useEffect, useState } from 'react';
import type { SentPrompt } from './composer';

/** Some commands never show in a conversation. */
const longestMs = 15_000;

/**
 * What was just sent, until the conversation shows another prompt. What a command said stays, as
 * the conversation may never have it. One that waits shows with the others that do.
 */
export function useSending(items: readonly ConversationItem[] | undefined) {
  const [sent, setSent] = useState<SentPrompt & { after: string | undefined }>();
  const last = items?.findLast(({ kind }) => kind === 'prompt')?.id;
  useEffect(() => {
    if (!sent || sent.said !== null) return;
    const timer = setTimeout(setSent, longestMs);
    return () => clearTimeout(timer);
  }, [sent]);
  return [
    sent && !sent.isWaiting && sent.after === last ? sent : undefined,
    (prompt: SentPrompt) => setSent({ ...prompt, after: last }),
  ] as const;
}
