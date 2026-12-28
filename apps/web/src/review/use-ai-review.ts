import {
  type AiReview,
  askFollowUpRoute,
  cancelAiReviewRoute,
  cancelFollowUpRoute,
  type FollowUpThread,
  type OpenChange,
  type Place,
  startAiReviewRoute,
} from '@eng/contracts';
import { useMutation } from '@tanstack/react-query';
import { callHub } from '../hub/call-hub';
import { slowMs } from '../hub/queries';

type Edit = (change: (current: OpenChange) => OpenChange) => void;

export interface AskFollowUpArgs {
  reviewId: string;
  threadId?: string | undefined;
  remarkId?: string | null | undefined;
  place?: Place | undefined;
  question: string;
}

/** Actions for starting/cancelling AI reviews and asking/cancelling follow-up questions. */
export function useAiReview(workspaceId: string, changeId: string, edit: Edit) {
  const params = { workspaceId, changeId };

  function setReview(review: AiReview) {
    edit((current) => ({
      ...current,
      aiReview: review,
      change: {
        ...current.change,
        aiReview: {
          state: review.state,
          findings: review.findingsAdded,
          verdict: review.verdict,
        },
      },
    }));
  }

  function upsertThread(thread: FollowUpThread) {
    edit((current) => {
      const exists = current.followUps.some((item) => item.id === thread.id);
      const followUps = exists
        ? current.followUps.map((item) => (item.id === thread.id ? thread : item))
        : [...current.followUps, thread];
      return { ...current, followUps };
    });
  }

  const start = useMutation({
    mutationFn: (machineId: string) =>
      callHub(startAiReviewRoute, { params, body: { machineId } }, undefined, slowMs),
    onSuccess: setReview,
  });

  const cancel = useMutation({
    mutationFn: (reviewId: string) =>
      callHub(cancelAiReviewRoute, { params: { ...params, reviewId } }),
    onSuccess: setReview,
  });

  const askFollowUp = useMutation({
    mutationFn: (body: AskFollowUpArgs) =>
      callHub(askFollowUpRoute, { params, body }, undefined, slowMs),
    onSuccess: upsertThread,
  });

  const cancelFollowUp = useMutation({
    mutationFn: (threadId: string) =>
      callHub(cancelFollowUpRoute, { params: { ...params, threadId } }),
    onSuccess: upsertThread,
  });

  return { start, cancel, askFollowUp, cancelFollowUp };
}

export type AiReviewActions = ReturnType<typeof useAiReview>;
