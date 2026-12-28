import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useRef } from 'react';
import type { Selection } from './selection';

const holdMs = 400;
/** Moving further than this before the hold is over means scrolling. */
const stillPx = 10;
const edgePx = 56;

interface Options {
  scroller: RefObject<HTMLElement | null>;
  onSelect: (selection: Selection | undefined) => void;
  onChoose: (selection: Selection) => void;
}

/**
 * Choosing lines to comment on. With a mouse: press a line number, and drag for more. By touch: tap
 * a line, or hold it and drag. A finger that moves at once scrolls, as everywhere.
 */
export function useLinePointer({ scroller, onSelect, onChoose }: Options) {
  const drag = useRef<Selection>(undefined);
  const point = useRef({ x: 0, y: 0 });
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const edge = useRef<ReturnType<typeof setInterval>>(undefined);
  /** The click that follows a drag has already been dealt with. */
  const ignoreClick = useRef(false);

  function begin(selection: Selection) {
    drag.current = selection;
    onSelect(selection);
    edge.current = setInterval(scrollAtEdge, 30);
  }

  function stop() {
    clearTimeout(hold.current);
    clearInterval(edge.current);
    drag.current = undefined;
  }

  function scrollAtEdge() {
    const box = scroller.current?.getBoundingClientRect();
    if (!box) return;
    const { y } = point.current;
    const by = y < box.top + edgePx * 2 ? -10 : y > box.bottom - edgePx ? 10 : 0;
    if (!by) return;
    scroller.current?.scrollBy(0, by);
    follow();
  }

  function follow() {
    const { x, y } = point.current;
    const line = lineAt(document.elementFromPoint(x, y));
    const current = drag.current;
    if (!current || line?.path !== current.path || line.hunk !== current.hunk) return;
    const to = line[current.side];
    if (to === undefined || to === current.to) return;
    drag.current = { ...current, to };
    onSelect(drag.current);
  }

  useEffect(() => {
    const element = scroller.current;
    // React listens passively, which can't stop the page from scrolling.
    const keepStill = (event: TouchEvent) => {
      if (drag.current) event.preventDefault();
    };
    element?.addEventListener('touchmove', keepStill, { passive: false });
    return () => {
      element?.removeEventListener('touchmove', keepStill);
      clearTimeout(hold.current);
      clearInterval(edge.current);
    };
  }, [scroller]);

  return {
    onPointerDown(event: PointerEvent) {
      ignoreClick.current = false;
      point.current = { x: event.clientX, y: event.clientY };
      const target = event.target as Element;
      const line = lineAt(target);
      if (!line || !event.isPrimary || event.button !== 0) return;
      if (event.pointerType === 'mouse') {
        if (!target.closest('button')) return;
        event.preventDefault();
        begin(line.selection);
      } else {
        hold.current = setTimeout(() => begin(line.selection), holdMs);
      }
    },
    onPointerMove(event: PointerEvent) {
      const { x, y } = point.current;
      const moved = Math.hypot(event.clientX - x, event.clientY - y);
      if (!drag.current) {
        if (moved > stillPx) clearTimeout(hold.current);
        return;
      }
      point.current = { x: event.clientX, y: event.clientY };
      follow();
    },
    onPointerUp() {
      const chosen = drag.current;
      stop();
      if (!chosen) return;
      ignoreClick.current = true;
      onChoose(chosen);
    },
    onPointerCancel() {
      if (drag.current) onSelect(undefined);
      stop();
    },
    onClick(event: MouseEvent) {
      const isTouch = (event.nativeEvent as globalThis.PointerEvent).pointerType === 'touch';
      const target = event.target as Element;
      const line = lineAt(target);
      if (ignoreClick.current || !line) return;
      if (isTouch || target.closest('button')) onChoose(line.selection);
    },
    onContextMenu(event: MouseEvent) {
      if (drag.current) event.preventDefault();
    },
  };
}

/** Reads what `Code` in code-lines.tsx wrote on the element. */
function lineAt(element: Element | null) {
  const cell = element?.closest<HTMLElement>('[data-hunk]');
  const { path, hunk, side, old, new: added } = cell?.dataset ?? {};
  if (!path || (side !== 'old' && side !== 'new')) return undefined;
  const numbers = { old: old ? Number(old) : undefined, new: added ? Number(added) : undefined };
  const number = numbers[side];
  if (number === undefined) return undefined;
  const selection = { path, hunk: Number(hunk), side, from: number, to: number };
  return { path, hunk: Number(hunk), ...numbers, selection };
}
