import type { Change } from '@eng/contracts';
import { StatusMark } from '@eng/ui';

type Blockers = Pick<Change, 'conflicts' | 'changesRequested'>;

/** What keeps a change from being merged and needs someone to act. Nothing when all is well. */
export function ChangeLabels({ change }: { change: Blockers }) {
  const { conflicts, changesRequested } = change;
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
    </>
  );
}

export function hasLabels({ conflicts, changesRequested }: Blockers): boolean {
  return conflicts === true || changesRequested.length > 0;
}

/** The same in words, with who asked. Shown where there is room for it. */
export function explainLabels(change: Blockers & Pick<Change, 'targetBranch'>): string {
  const names = (askedAgain: boolean) =>
    change.changesRequested
      .filter((each) => each.askedAgain === askedAgain)
      .map(({ by }) => by)
      .join(', ');
  const [waiting, answered] = [names(false), names(true)];
  return [
    change.conflicts && `Conflicts with ${change.targetBranch}.`,
    waiting && `${waiting} requested changes and has not been asked to look again.`,
    answered && `${answered} requested changes and has been asked to look again.`,
  ]
    .filter(Boolean)
    .join(' ');
}
