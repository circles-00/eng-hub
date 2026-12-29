import { useEffect, useEffectEvent } from 'react';

/** Runs what a key stands for, once for each press, unless the user is typing, or a dialog or menu is open. */
export function useKeys(actions: Readonly<Record<string, () => void>>): void {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.target as Element;
    if (target.closest?.('input:not([type=checkbox]), textarea, select')) return;
    if (document.querySelector('[role=dialog], [role=menu]')) return;
    if (!Object.hasOwn(actions, event.key)) return;
    event.preventDefault();
    if (event.repeat) return;
    actions[event.key]?.();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => press(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
