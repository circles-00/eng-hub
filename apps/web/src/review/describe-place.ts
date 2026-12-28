import type { Place } from '@eng/contracts';

export function describePlace(place: Place): string {
  if (place.kind === 'change') return 'Whole change';
  if (place.kind === 'file') return 'Whole file';
  const { start, end, side } = place;
  const lines = start === end ? `Line ${start}` : `Lines ${start} to ${end}`;
  return side === 'old' ? `${lines}, before the change` : lines;
}

export const nameOf = (path: string) => path.split('/').at(-1) ?? path;

export const folderOf = (path: string) => path.split('/').slice(0, -1).join('/');
