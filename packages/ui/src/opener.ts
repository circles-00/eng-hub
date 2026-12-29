import type { MouseEvent, ReactElement, ReactNode } from 'react';

/** An empty router link, `<a>` or `<button>`. The component that gets it fills in the content. */
export type Opener = ReactElement<{
  children?: ReactNode;
  onClick?: (event: MouseEvent) => void;
}>;
