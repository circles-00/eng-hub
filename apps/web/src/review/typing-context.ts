import { createContext, use, useCallback, useMemo, useState } from 'react';
import { type TypedText, useTyped } from './use-typed';

export interface Typing {
  typed: TypedText;
  /** The key of what is being typed and should have the focus. */
  focusKey: string | undefined;
  clearFocus: () => void;
  /** Goes on with what was typed under this key, or starts with `text`. */
  start: (key: string, text?: string) => void;
}

export const TypingContext = createContext<Typing | undefined>(undefined);

export function useTyping(): Typing {
  const typing = use(TypingContext);
  if (!typing) throw new Error('This must be inside a review');
  return typing;
}

/** For the page that provides the context. */
export function useNewTyping(changeId: string): Typing {
  const typed = useTyped(changeId);
  const [focusKey, setFocusKey] = useState<string>();
  const clearFocus = useCallback(() => setFocusKey(undefined), []);
  return useMemo(
    () => ({
      typed,
      focusKey,
      clearFocus,
      start(key, text = '') {
        if (typed.typed[key] === undefined) typed.set(key, text);
        setFocusKey(key);
      },
    }),
    [typed, focusKey, clearFocus],
  );
}
