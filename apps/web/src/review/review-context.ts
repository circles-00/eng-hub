import type { OpenChange, Place, Remark } from '@eng/contracts';
import { createContext, use } from 'react';
import type { Note } from './rows';
import type { AiReviewActions } from './use-ai-review';
import type { Remarks } from './use-remarks';

export type FollowUpTarget =
  | { kind: 'thread'; threadId: string }
  | { kind: 'finding'; remark: Remark }
  | { kind: 'place'; place: Place };

export interface Review {
  open: OpenChange;
  /** False in an archived workspace, and once the change is closed. */
  canEdit: boolean;
  /** Kept here, because the overview is not drawn while it is scrolled away. */
  description: { isOpen: boolean; setOpen: (open: boolean) => void };
  remarks: Remarks;
  ai: AiReviewActions;
  /** The note that is open. Findings show their details then. */
  activeId: string | undefined;
  setActive: (id: string | undefined) => void;
  /** Accepts or dismisses a finding, or takes that back, and goes on to the next one. */
  decide: (finding: Remark, decision: 'accepted' | 'dismissed') => void;
  /** Says whether a finding that someone fixed really is. */
  checkFix: (finding: Remark, fix: 'accepted' | 'rejected') => void;
  startComment: (place: Place) => void;
  openFollowUp: (target: FollowUpTarget) => void;
  /** Goes to its place in the code. */
  openNote: (note: Pick<Note, 'id' | 'place'>) => void;
  /** The unresolved comments that one agent is to fix. Kept here, as with the description. */
  chosenThreads: ReadonlySet<string>;
  setChosenThreads: (ids: ReadonlySet<string>) => void;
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
