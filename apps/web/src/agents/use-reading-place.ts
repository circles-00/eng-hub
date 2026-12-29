import type { ConversationItem } from '@eng/contracts';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** This close to the end, the view stays at the end. */
const nearEnd = 80;

/** What is at the top of the view, and how far below that top it begins. */
interface Place {
  item: string;
  offset: number;
  /** Of the item, and how wide it was then. In another width it has another height. */
  height: number;
  width: number;
}

/** What is being read in each agent. Not there for one that is read at its end. */
const places = new Map<string, Place>();

const isStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Keeps what is being read where it is, whatever comes, grows or changes its width around it, and
 * also for coming back to it. At the end it stays at the end. Everything is put in place before it
 * is painted, and only what comes while the user watches scrolls smoothly.
 *
 * `list` has the items as its first children, in the same order.
 */
export function useReadingPlace(
  agentId: string,
  items: readonly ConversationItem[] | undefined,
  isLive: boolean,
) {
  const box = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = useRef(items);
  const wasLive = useRef(false);
  /** Where a smooth scroll to the end leads. */
  const glidesTo = useRef<number>(undefined);
  /** Something at the end was pressed, and it may open below the pointer. */
  const isPressed = useRef(false);
  const [isAway, setAway] = useState(() => places.has(agentId));

  const goToEnd = useCallback((isSmooth: boolean) => {
    const element = box.current;
    if (!element) return;
    const end = element.scrollHeight - element.clientHeight;
    if (!isSmooth || isStill() || end <= element.scrollTop + 1) {
      glidesTo.current = undefined;
      element.scrollTop = end;
    } else if (glidesTo.current !== end) {
      glidesTo.current = end;
      element.scrollTo({ top: end, behavior: 'smooth' });
    }
  }, []);

  /** What is at the top of the view, whether or not that is the end. */
  const look = useCallback((): Place | undefined => {
    const element = box.current;
    const children = list.current?.children;
    if (!element || !children) return undefined;
    for (const [index, item] of (shown.current ?? []).entries()) {
      const child = children[index];
      if (!(child instanceof HTMLElement)) return undefined;
      const { offsetTop, offsetHeight: height, offsetWidth: width } = child;
      const offset = offsetTop - element.scrollTop;
      if (offset + height > 0) return { item: item.id, offset, height, width };
    }
    return undefined;
  }, []);

  const note = useCallback(() => {
    const element = box.current;
    if (!element || !list.current) return;
    const below = element.scrollHeight - element.scrollTop - element.clientHeight;
    const place = below < nearEnd ? undefined : look();
    if (place) places.set(agentId, place);
    else places.delete(agentId);
    isPressed.current = false;
    setAway(place !== undefined);
  }, [agentId, look]);

  const settle = useCallback(
    (isNews: boolean) => {
      const place = places.get(agentId);
      const index = shown.current?.findIndex(({ id }) => id === place?.item) ?? -1;
      const child = list.current?.children[index];
      if (box.current && place && child instanceof HTMLElement) {
        const { offset, height, width } = place;
        const isOther = offset < 0 && child.offsetWidth !== width;
        box.current.scrollTop =
          child.offsetTop - (isOther ? (offset * child.offsetHeight) / height : offset);
      } else {
        places.delete(agentId);
        goToEnd(isNews);
      }
      setAway(places.has(agentId));
    },
    [agentId, goToEnd],
  );

  useLayoutEffect(() => {
    if (isPressed.current) places.delete(agentId);
    isPressed.current = false;
    // What comes first, or came while nobody watched, is just there.
    const isNews = wasLive.current && isLive && items?.[0]?.id === shown.current?.[0]?.id;
    wasLive.current = isLive;
    shown.current = items;
    if (list.current) settle(isNews);
  }, [agentId, items, isLive, settle]);

  const hasList = items !== undefined;
  useLayoutEffect(() => {
    const element = box.current;
    const content = list.current;
    if (!hasList || !element || !content) return;
    // The question or the keyboard takes some of the height, and code or a font settles later.
    const observer = new ResizeObserver(() => {
      settle(glidesTo.current !== undefined);
      if (isPressed.current) note();
    });
    observer.observe(element);
    observer.observe(content);
    return () => observer.disconnect();
  }, [hasList, settle, note]);

  const letGo = () => {
    glidesTo.current = undefined;
  };
  return {
    box,
    list,
    isAway,
    goToEnd() {
      places.delete(agentId);
      setAway(false);
      goToEnd(true);
    },
    handlers: {
      onScroll() {
        const { current: element } = box;
        if (!element) return;
        if (glidesTo.current === undefined) note();
        else if (element.scrollTop >= glidesTo.current - 1) letGo();
      },
      onScrollEnd() {
        letGo();
        note();
      },
      onWheel: letGo,
      onTouchStart: letGo,
      onClickCapture({ target }: { target: EventTarget }) {
        if (places.has(agentId)) return;
        if (!(target instanceof Element) || !target.closest('summary, button')) return;
        const place = look();
        if (!place) return;
        places.set(agentId, place);
        isPressed.current = true;
      },
    },
  };
}
