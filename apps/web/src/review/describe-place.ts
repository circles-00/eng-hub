import type { Place, Thread } from '@eng/contracts';

export function describePlace(place: Place): string {
  if (place.kind === 'change') return 'Whole change';
  if (place.kind === 'file') return 'Whole file';
  const { start, end, side } = place;
  const lines = start === end ? `Line ${start}` : `Lines ${start} to ${end}`;
  return side === 'old' ? `${lines}, before the change` : lines;
}

export const nameOf = (path: string) => path.split('/').at(-1) ?? path;

export const folderOf = (path: string) => path.split('/').slice(0, -1).join('/');

/** The file by its name, and where in it. */
export function whereOf({ place, outdated }: Pick<Thread, 'place' | 'outdated'>): string {
  const file = place.kind === 'change' ? '' : `${nameOf(place.path)}, `;
  return `${file}${describePlace(place).toLowerCase()}${outdated ? ', outdated' : ''}`;
}
