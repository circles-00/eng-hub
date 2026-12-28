import { type CSSProperties, useEffect, useState } from 'react';

/** Less than this is only the browser's own bar going away. */
const leastKeyboard = 120;

/**
 * Where the page can be seen while a phone's keyboard is open. The keyboard covers the page
 * without making it smaller, so the prompt would be behind it.
 */
export function useRoomAboveKeyboard(): CSSProperties | undefined {
  const [room, setRoom] = useState<{ top: number; height: number }>();
  useEffect(() => {
    const visible = window.visualViewport;
    if (!visible) return;
    const measure = () => {
      const { height, offsetTop: top, scale } = visible;
      const isOpen = scale === 1 && window.innerHeight - height > leastKeyboard;
      setRoom((last) => {
        if (!isOpen) return undefined;
        return last?.top === top && last.height === height ? last : { top, height };
      });
    };
    visible.addEventListener('resize', measure);
    visible.addEventListener('scroll', measure);
    return () => {
      visible.removeEventListener('resize', measure);
      visible.removeEventListener('scroll', measure);
    };
  }, []);
  return room;
}
