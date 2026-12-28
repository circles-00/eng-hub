import type { AiReview, FollowUpThread } from '@eng/contracts';

/**
 * Merges an AI review update without letting a stale HTTP response overwrite newer live events
 * for the same review run.
 */
export function mergeAiReview(current: AiReview | null, incoming: AiReview): AiReview {
  if (!current || current.id !== incoming.id) return incoming;
  if (current.state !== 'running' && incoming.state === 'running') return current;
  if (
    current.state === 'running' &&
    incoming.state === 'running' &&
    incoming.steps.length < current.steps.length
  ) {
    return current;
  }
  return incoming;
}

/**
 * Merges a follow-up thread update without letting a stale HTTP response overwrite newer streamed
 * chunks or the completed assistant message.
 */
export function mergeFollowUp(
  current: FollowUpThread | undefined,
  incoming: FollowUpThread,
): FollowUpThread {
  if (!current) return incoming;
  if (incoming.messages.length < current.messages.length) return current;
  if (incoming.messages.length === current.messages.length) {
    if (current.state !== 'answering' && incoming.state === 'answering') return current;
    if (
      current.state === 'answering' &&
      incoming.state === 'answering' &&
      (incoming.streaming?.length ?? 0) < (current.streaming?.length ?? 0)
    ) {
      return current;
    }
  }
  return incoming;
}
