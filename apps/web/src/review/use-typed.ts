import { type Place, placeSchema } from '@eng/contracts';
import { useMemo, useRef, useState } from 'react';
import { z } from 'zod';

// What is being typed is kept in this browser with every key press, so that nothing is lost when
// the page is left, reloaded or closed. Saving a comment moves it to the hub.

const typedSchema = z.record(z.string(), z.string());

type Typed = Readonly<Record<string, string>>;

const storageKey = (changeId: string) => `eng.typed.${changeId}`;

function read(changeId: string): Typed {
  try {
    const saved = typedSchema.parse(JSON.parse(localStorage.getItem(storageKey(changeId)) ?? '{}'));
    return Object.fromEntries(Object.entries(saved).filter(([, text]) => text !== ''));
  } catch {
    return {};
  }
}

export function useTyped(changeId: string) {
  const [typed, setTyped] = useState(() => read(changeId));
  // Saving a comment takes a while, and other text may be typed until it is done.
  const latest = useRef(typed);

  return useMemo(() => {
    function save(next: Typed) {
      latest.current = next;
      if (Object.keys(next).length === 0) localStorage.removeItem(storageKey(changeId));
      else localStorage.setItem(storageKey(changeId), JSON.stringify(next));
      setTyped(next);
    }
    return {
      typed,
      set: (key: string, text: string) => save({ ...latest.current, [key]: text }),
      clear(key: string) {
        const { [key]: _, ...others } = latest.current;
        save(others);
      },
    };
  }, [changeId, typed]);
}

export type TypedText = ReturnType<typeof useTyped>;

const placePrefix = 'place:';

/** Line numbers mean something in one commit only. */
export const placeKey = (commit: string, place: Place) =>
  placePrefix + JSON.stringify([commit, place]);

const placeKeySchema = z.tuple([z.string(), placeSchema]);

export interface TypedPlace {
  key: string;
  /** Where it goes now. Lines of an earlier commit become the whole file. */
  place: Place;
  /** Where it was begun, when that is not where it goes. */
  begunOn: Place | undefined;
}

/** The places of new comments that are being written. */
export function typedPlaces(keys: readonly string[], commit: string): TypedPlace[] {
  return keys.flatMap((key) => {
    if (!key.startsWith(placePrefix)) return [];
    const [begunIn, place] = placeKeySchema.parse(JSON.parse(key.slice(placePrefix.length)));
    if (place.kind !== 'lines' || begunIn === commit) return { key, place, begunOn: undefined };
    return { key, place: { kind: 'file', path: place.path }, begunOn: place };
  });
}
