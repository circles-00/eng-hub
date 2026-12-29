/**
 * Tells only whoever listened last. One that stops late, after another took its place, leaves the
 * other alone: React can open a terminal again before the one before it has closed.
 */
export function latestListener<Value>() {
  let current: ((value: Value) => void) | undefined;
  return {
    listen(next: (value: Value) => void) {
      current = next;
      return () => {
        if (current === next) current = undefined;
      };
    },
    tell: (value: Value) => current?.(value),
  };
}
