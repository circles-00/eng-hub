export interface PressedKey {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat: boolean;
  /** The press belongs to an input method, which builds a character with it. */
  isComposing: boolean;
}

/**
 * What a press of Enter does in the prompt box. `later` waits until the agent is done, if it is at
 * work. Undefined leaves the key to the box, and `nothing` takes it away.
 */
export function enterDoes(
  { key, shiftKey, ctrlKey, metaKey, repeat, isComposing }: PressedKey,
  isTouch: boolean,
): 'later' | 'now' | 'nothing' | undefined {
  if (key !== 'Enter' || shiftKey || isComposing) return undefined;
  const isNow = ctrlKey || metaKey;
  // On the keyboard of a phone Enter is the only way to a new line.
  if (isTouch && !isNow) return undefined;
  if (repeat) return 'nothing';
  return isNow ? 'now' : 'later';
}
