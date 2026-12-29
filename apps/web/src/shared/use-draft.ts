import { useRef, useState } from 'react';
import { z } from 'zod';

const draftSchema = z.object({
  text: z.string(),
  /** The saved text that it started from. */
  original: z.string(),
});

type Draft = z.infer<typeof draftSchema>;

/**
 * Text that is being changed. It is kept in this browser with every key press, so leaving or
 * reloading the page loses nothing.
 */
export function useDraft(name: string, saved: string) {
  const key = `eng.draft.${name}`;
  const [kept, setKept] = useState(() => read(key));
  /** Also between a change and the next render. */
  const latest = useRef(kept);
  const draft = kept?.text === saved ? undefined : kept;

  function keep(next: Draft | undefined) {
    if (next) localStorage.setItem(key, JSON.stringify(next));
    else localStorage.removeItem(key);
    latest.current = next;
    setKept(next);
  }

  function change(text: string) {
    keep(text === saved ? undefined : { text, original: latest.current?.original ?? saved });
  }

  return {
    text: draft?.text ?? saved,
    isChanged: draft !== undefined,
    /** The saved text was changed elsewhere since this was started. */
    isBehind: draft !== undefined && draft.original !== saved,
    change,
    /** For what is done later than the render that this is from, when more may have been typed. */
    update: (edit: (text: string) => string) => change(edit(latest.current?.text ?? saved)),
    discard: () => keep(undefined),
    /** Goes on with this text, although the saved one changed. */
    keepMine: () => draft && keep({ ...draft, original: saved }),
  };
}

function read(key: string): Draft | undefined {
  try {
    return draftSchema.parse(JSON.parse(localStorage.getItem(key) ?? ''));
  } catch {
    return undefined;
  }
}
