import { useMedia } from '../shared/use-media';

/** A phone held either way. A small window on a computer gets the same layout. */
export const usePhone = () =>
  useMedia('(max-width: 639px), (max-height: 500px) and (pointer: coarse)');
