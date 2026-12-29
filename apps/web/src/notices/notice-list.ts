import type { Notice, NoticeEvent } from '@eng/contracts';

export const needsAnswer = ({ kind }: Pick<Notice, 'kind'>) => kind === 'agent_needs_you';

/**
 * One that the page has. What still waits for an answer stays known after the user put it away, so
 * that the hub does not bring it back with the next connection.
 */
export interface HeldNotice extends Notice {
  isAway?: true;
}

/** The notices of the page, the newest first. */
export function withEvent(held: readonly HeldNotice[], event: NoticeEvent): readonly HeldNotice[] {
  if (event.type === 'waiting') {
    const left = held.filter((each) => !needsAnswer(each) || event.tags.includes(each.tag));
    return left.length === held.length ? held : left;
  }
  const { notice, isNews } = event;
  const before = held.find(({ tag }) => tag === notice.tag);
  const isSame =
    before?.id === notice.id ||
    (!isNews && before?.questionId === notice.questionId && before?.body === notice.body);
  if (!before || !isSame) return [notice, ...held.filter((each) => each !== before)];
  // The push of it may have come first, which can lack the answers.
  if (before.actions || !notice.actions) return held;
  return held.map((each) => (each === before ? { ...before, actions: notice.actions } : each));
}

export const putAway = (
  held: readonly HeldNotice[],
  isPut: (notice: Notice) => boolean,
): readonly HeldNotice[] =>
  held.flatMap((each) => {
    if (!isPut(each)) return [each];
    return needsAnswer(each) ? [{ ...each, isAway: true as const }] : [];
  });

const longestText = 200;
/** Of one that does not fit, enough to know what it is about. */
const longestCut = 90;
const mostLines = 6;

/**
 * What a notice shows of its text. `isWhole` is false when there is more of it, as nobody should
 * approve the half of a command.
 */
export function textOf({ body }: Pick<Notice, 'body'>): { text: string; isWhole: boolean } {
  const lines = body.split('\n').filter((line) => line.trim() !== '');
  const text = lines.slice(0, mostLines).join('\n');
  const isWhole = lines.length <= mostLines && text.length <= longestText;
  return { text: isWhole ? text : `${text.slice(0, longestCut).trimEnd()}…`, isWhole };
}
