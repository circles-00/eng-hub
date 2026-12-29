const gap = 8;
/** Below the bar that stays on top of narrow pages. */
const highest = 60;
const controls = ':is(main, nav) :is(a[href], button, input, select, textarea)';

/** Below the header, which has the main button on most pages. */
export function belowHeader(): number {
  const header = document.querySelector('main header')?.getBoundingClientRect();
  const below = Math.min((header?.bottom ?? 0) + scrollY, innerHeight * 0.4);
  return Math.max(below, highest) + gap;
}

/**
 * The first place from the header down where the notices cover no control for good, if there is one.
 * A control that can be scrolled away from under them is not in the way.
 */
export function findFreePlace(stack: HTMLElement): number | undefined {
  const first = belowHeader();
  const { left, right, height } = stack.getBoundingClientRect();
  const besides = [...document.querySelectorAll(controls)]
    .map((control) => ({ control, rect: control.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 1 && rect.right > left && rect.left < right);
  const isFree = (top: number) =>
    besides.every(({ control, rect }) => {
      const isCovered = rect.bottom > top && rect.top < top + height;
      return !isCovered || canScrollAway(control, rect, { top, bottom: top + height });
    });
  const lower = besides.map(({ rect }) => rect.bottom + gap).filter((top) => top > first);
  const places = [first, ...lower.sort((a, b) => a - b)];
  return places.find((top) => top + height <= innerHeight - gap && isFree(top));
}

function canScrollAway(control: Element, rect: DOMRect, notices: { top: number; bottom: number }) {
  for (let at: Element | null = control; at; at = at.parentElement) {
    const { overflowY, position } = getComputedStyle(at);
    const isPage = at === document.scrollingElement;
    if (isPage || overflowY === 'auto' || overflowY === 'scroll') {
      const view = isPage ? { top: highest, bottom: innerHeight } : at.getBoundingClientRect();
      // It is out of sight by itself.
      if (rect.bottom <= view.top || rect.top >= view.bottom) return true;
      const left = at.scrollHeight - at.clientHeight - at.scrollTop;
      const goesUp = left >= rect.bottom - notices.top && notices.top - rect.height >= view.top;
      const goesDown =
        at.scrollTop >= notices.bottom - rect.top && notices.bottom + rect.height <= view.bottom;
      if (goesUp || goesDown) return true;
    }
    if (position === 'fixed' || position === 'sticky') return false;
  }
  return false;
}
