import type { Change } from '@eng/contracts';
import { setting, words } from '../shared/browser-memory';
import { allChanges, type ChangeGroup } from './change-lists';

export const orders = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'smallest', label: 'Smallest first' },
] as const;

type Order = (typeof orders)[number]['value'];

export interface Arrangement {
  order: Order;
  /** Empty for everyone. */
  author: string;
  drafts: 'yes' | 'no';
}

const orderSetting = setting(
  'review-order',
  orders.map(({ value }) => value),
  'newest',
);
const draftSetting = setting('show-draft-changes', ['yes', 'no'], 'yes');
const authorSetting = (workspaceId: string) => words(`review-author.${workspaceId}`);

/** What the user chose last, so that a review steps through the same list it was opened from. */
export function readArrangement(workspaceId: string): Arrangement {
  return {
    order: orderSetting.read(),
    author: authorSetting(workspaceId).read(),
    drafts: draftSetting.read(),
  };
}

export function rememberArrangement(
  workspaceId: string,
  { order, author, drafts }: Arrangement,
): void {
  orderSetting.remember(order);
  authorSetting(workspaceId).remember(author);
  draftSetting.remember(drafts);
}

const lines = ({ size }: Change) => (size ? size.additions + size.deletions : Infinity);

const compare: Record<Order, (a: Change, b: Change) => number> = {
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
  oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  // One that was not counted yet comes last, and two of those are equal.
  smallest: (a, b) => (lines(a) === lines(b) ? 0 : lines(a) - lines(b)),
};

/** Projects stand in the order of their first change. */
export function arrange(
  groups: readonly ChangeGroup[],
  { order, author, drafts }: Arrangement,
): ChangeGroup[] {
  return groups
    .map((group) => ({
      ...group,
      changes: group.changes
        .filter(
          (change) => (!author || change.author === author) && (drafts === 'yes' || !change.draft),
        )
        .sort(compare[order]),
    }))
    .filter(({ changes }) => changes.length > 0)
    .sort(({ changes: [a] }, { changes: [b] }) => (a && b ? compare[order](a, b) : 0));
}

/** The chosen one stays, also when nothing of theirs is in the list any more. */
export function authorOptions(groups: readonly ChangeGroup[], chosen: string) {
  const counts = new Map(chosen ? [[chosen, 0]] : []);
  for (const { author } of allChanges(groups)) counts.set(author, (counts.get(author) ?? 0) + 1);
  const authors = [...counts].sort(([a], [b]) => a.localeCompare(b));
  return [
    { value: '', label: 'All authors' },
    ...authors.map(([author, count]) => ({ value: author, label: `${author} (${count})` })),
  ];
}
