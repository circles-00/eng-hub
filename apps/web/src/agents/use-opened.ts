import { useState } from 'react';

const opened = new Set<string>();

/** Whether the user opened a part of a conversation, also after leaving it and coming back. */
export function useOpened(part: string) {
  const [isOpen, setOpen] = useState(() => opened.has(part));
  return [
    isOpen,
    (next: boolean) => {
      if (next) opened.add(part);
      else opened.delete(part);
      setOpen(next);
    },
  ] as const;
}
