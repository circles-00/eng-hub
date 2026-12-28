import type { ConversationItem } from '@eng/contracts';
import { useEffect, useState } from 'react';

/** Some commands never show in a conversation. */
const longestMs = 15_000;

/** What was just sent, until the conversation shows another prompt. */
export function useSending(items: readonly ConversationItem[] | undefined) {
  const [sent, setSent] = useState<{ text: string; after: string | undefined }>();
  const last = items?.findLast(({ kind }) => kind === 'prompt')?.id;
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(setSent, longestMs);
    return () => clearTimeout(timer);
  }, [sent]);
  return [
    sent && sent.after === last ? sent.text : undefined,
    (text: string) => setSent({ text, after: last }),
  ] as const;
}
