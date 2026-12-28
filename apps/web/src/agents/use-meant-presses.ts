import { useEffect, useRef, useState } from 'react';

/** Longer than the slowest double click. */
const settleMs = 600;

/**
 * Tells whether a press was meant for what is shown now: it began after `id` had been there for a
 * moment. The second half of a double click, or a key that is held down, is not.
 */
export function useMeantPresses(id: string | undefined) {
  const [settled, setSettled] = useState<string>();
  /** What the press that is under way began on. */
  const begun = useRef<string | null>(undefined);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(id), settleMs);
    return () => clearTimeout(timer);
  }, [id]);

  const shown = settled === id ? id : undefined;
  const begin = () => {
    begun.current = shown ?? null;
  };
  return {
    /** For whatever is around the buttons. */
    watch: {
      onPointerDownCapture: begin,
      onKeyDownCapture({ repeat }: { repeat: boolean }) {
        if (repeat) begun.current = null;
        else begin();
      },
    },
    /** A screen reader can press without a pointer or a key. */
    isMeant(): boolean {
      const on = begun.current === undefined ? shown : begun.current;
      begun.current = undefined;
      return shown !== undefined && on === shown;
    },
  };
}
