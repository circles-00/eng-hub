import type { ChangeListName } from '@eng/contracts';
import { IconButton } from '@eng/ui';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { arrange, readArrangement } from '../reviews/arrange';
import { allChanges, useChangeLists } from '../reviews/change-lists';
import { useWorkspace } from '../shell/workspace';
import styles from './review-page.module.css';

interface Neighbours {
  changeId: string;
  list: ChangeListName | undefined;
}

/** Where the change stands in the list it was opened from. */
export function useNeighbours({ changeId, list = 'to_review' }: Neighbours) {
  const { id: workspaceId } = useWorkspace();
  const groups = useChangeLists(workspaceId, list).data?.groups ?? [];
  const arrangement = readArrangement(workspaceId, list);
  const chosen = allChanges(arrange(groups, arrangement));
  // A link can lead to one that the user's filters leave out.
  const changes = chosen.some(({ id }) => id === changeId)
    ? chosen
    : allChanges(
        arrange(groups, { ...arrangement, author: '', drafts: 'yes', onlyUnresolved: 'no' }),
      );
  const index = changes.findIndex(({ id }) => id === changeId);
  return {
    index,
    count: changes.length,
    previous: index < 0 ? undefined : changes[index - 1],
    next: index < 0 ? undefined : changes[index + 1],
  };
}

export function ChangePosition(props: Neighbours) {
  const { id: workspaceId } = useWorkspace();
  const navigate = useNavigate();
  const { index, count, previous, next } = useNeighbours(props);
  if (index < 0) return null;
  const go = (changeId: string) =>
    navigate({
      to: '/w/$workspaceId/reviews/$changeId',
      params: { workspaceId, changeId },
      search: { list: props.list },
    });
  return (
    <div className={styles.position}>
      <IconButton
        label="Previous change"
        icon={ChevronLeft}
        disabled={!previous}
        onClick={() => previous && go(previous.id)}
      />
      {index + 1} of {count}
      <IconButton
        label="Next change"
        icon={ChevronRight}
        disabled={!next}
        onClick={() => next && go(next.id)}
      />
    </div>
  );
}
