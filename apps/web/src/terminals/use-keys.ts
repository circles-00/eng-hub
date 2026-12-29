import { useEffect, useEffectEvent } from 'react';

/**
 * Runs what a key stands for, unless the user is typing, or a dialog or menu is open. An arrow is
 * named with the Shift that it needs, as the page scrolls without it.
 */
export function useKeys(actions: Readonly<Record<string, () => void>>): void {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.target as Element;
    if (target.closest?.('input:not([type=checkbox]), textarea, select')) return;
    if (document.querySelector('[role=dialog], [role=menu]')) return;
    const isArrow = event.key.startsWith('Arrow');
    const name = isArrow && event.shiftKey ? `Shift+${event.key}` : event.key;
    if (!Object.hasOwn(actions, name)) return;
    event.preventDefault();
    actions[name]?.();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => press(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
