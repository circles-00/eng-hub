import type { Change } from '@eng/contracts';
import { StatusMark } from '@eng/ui';

type Labelled = Pick<Change, 'conflicts' | 'changesRequested' | 'approvals' | 'unresolvedComments'>;

/** What keeps a change from being merged, or lets it. What needs someone to act comes first. */
export function ChangeLabels({ change }: { change: Labelled }) {
  const { conflicts, changesRequested, approvals, unresolvedComments } = change;
  const isAnswered = changesRequested.every(({ askedAgain }) => askedAgain);
  return (
    <>
      {conflicts && <StatusMark kind="failure">Conflicts</StatusMark>}
      {changesRequested.length > 0 &&
        (isAnswered ? (
          <StatusMark kind="progress">Re-review requested</StatusMark>
        ) : (
          <StatusMark kind="attention">Changes requested</StatusMark>
        ))}
      {approvals.by.length > 0 &&
        (approvals.enough ? (
          <StatusMark kind="approved">Approved</StatusMark>
        ) : (
          <StatusMark kind="idle">Partly approved</StatusMark>
        ))}
      {unresolvedComments !== null && unresolvedComments > 0 && (
        <StatusMark kind="attention">{unresolvedWords(unresolvedComments)}</StatusMark>
      )}
    </>
  );
}

export const unresolvedWords = (count: number) =>
  count === 1 ? '1 unresolved comment' : `${count} unresolved comments`;

export function hasLabels(change: Labelled): boolean {
  const { conflicts, changesRequested, approvals, unresolvedComments } = change;
  return (
    conflicts === true ||
    changesRequested.length > 0 ||
    approvals.by.length > 0 ||
    (unresolvedComments ?? 0) > 0
  );
}

/** The same in words, with who said it. Shown where there is room for it. */
export function explainLabels(change: Labelled & Pick<Change, 'targetBranch'>): string {
  const names = (askedAgain: boolean) =>
    change.changesRequested
      .filter((each) => each.askedAgain === askedAgain)
      .map(({ by }) => by)
      .join(', ');
  const { by, enough } = change.approvals;
  const [waiting, answered] = [names(false), names(true)];
  return [
    change.conflicts && `Conflicts with ${change.targetBranch}.`,
    waiting && `${waiting} requested changes and has not been asked to look again.`,
    answered && `${answered} requested changes and has been asked to look again.`,
    by.length > 0 && `Approved by ${by.join(', ')}.`,
    by.length > 0 && !enough && 'It still needs other approvals.',
  ]
    .filter(Boolean)
    .join(' ');
}
