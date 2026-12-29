import type { Notice, NoticeEvent } from '@eng/contracts';

export const needsAnswer = ({ kind }: Pick<Notice, 'kind'>) => kind === 'agent_needs_you';

/** The notices that wait, the newest first. */
export function withEvent(notices: readonly Notice[], event: NoticeEvent): readonly Notice[] {
  if (event.type === 'settled') {
    return notices.filter((each) => each.tag !== event.tag || !needsAnswer(each));
  }
  const { notice } = event;
  return [notice, ...notices.filter(({ tag }) => tag !== notice.tag)];
}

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
