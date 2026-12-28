import { describePlace } from '../review/describe-place';
import type { TypedPlace } from '../review/use-typed';

export interface WrittenComment extends Pick<TypedPlace, 'place' | 'begunOn'> {
  text: string;
}

/** Comments on what an agent changed, as one prompt. */
export function writeComments(comments: readonly WrittenComment[]): string {
  const parts = comments.map(({ place, begunOn, text }) => {
    const path = place.kind === 'change' ? 'All changes' : place.path;
    const where = describePlace(begunOn ?? place).toLowerCase();
    const about = begunOn ? `${where}, as it was before your latest edits` : where;
    return `${path}, ${about}:\n${text.trim()}`;
  });
  const start =
    comments.length === 1
      ? 'I have a comment on your changes. Please work it in.'
      : `I have ${comments.length} comments on your changes. Please work them in.`;
  return [start, ...parts].join('\n\n');
}
