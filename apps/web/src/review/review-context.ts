import type { OpenChange, Place, Remark } from '@eng/contracts';
import { createContext, use } from 'react';
import type { Remarks } from './use-remarks';
import type { TypedText } from './use-typed';

export interface Review {
  open: OpenChange;
  /** False in an archived workspace, and once the change is closed. */
  canEdit: boolean;
  remarks: Remarks;
  typed: TypedText;
  /** The note that is open. Findings show their details then. */
  activeId: string | undefined;
  setActive: (id: string | undefined) => void;
  /** Accepts or dismisses a finding, or takes that back, and goes on to the next one. */
  decide: (finding: Remark, decision: 'accepted' | 'dismissed') => void;
  /** The key of what is being typed and should have the focus. */
  focusKey: string | undefined;
  startTyping: (key: string, text?: string) => void;
  startComment: (place: Place) => void;
}

export const ReviewContext = createContext<Review | undefined>(undefined);

export function useReview(): Review {
  const review = use(ReviewContext);
  if (!review) throw new Error('This must be inside a review');
  return review;
}

/** Whether it is part of a review that is not finished yet, so it can't change now. */
export function isBeingPosted({ submission }: OpenChange, remarkId: string): boolean {
  return (
    submission?.unfinished === true &&
    submission.comments.some((comment) => comment.remarkId === remarkId)
  );
}
