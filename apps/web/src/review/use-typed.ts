import type { Place } from '@eng/contracts';
import { useState } from 'react';
import { z } from 'zod';

// What is being typed is kept in this browser with every key press, so that nothing is lost when
// the page is left, reloaded or closed. Saving a comment moves it to the hub.

const typedSchema = z.record(z.string(), z.string());

type Typed = Readonly<Record<string, string>>;

const storageKey = (changeId: string) => `eng.typed.${changeId}`;

function read(changeId: string): Typed {
  try {
    return typedSchema.parse(JSON.parse(localStorage.getItem(storageKey(changeId)) ?? '{}'));
  } catch {
    return {};
  }
}

export function useTyped(changeId: string) {
  const [typed, setTyped] = useState(() => read(changeId));

  function save(next: Typed) {
    if (Object.keys(next).length === 0) localStorage.removeItem(storageKey(changeId));
    else localStorage.setItem(storageKey(changeId), JSON.stringify(next));
    setTyped(next);
  }

  return {
    typed,
    set: (key: string, text: string) => save({ ...typed, [key]: text }),
    clear(...keys: string[]) {
      save(Object.fromEntries(Object.entries(typed).filter(([key]) => !keys.includes(key))));
    },
  };
}

export type TypedText = ReturnType<typeof useTyped>;

const placePrefix = 'place:';

export const placeKey = (place: Place) => {
  if (place.kind === 'change') return `${placePrefix}["change"]`;
  const lines = place.kind === 'lines' ? [place.side, place.start, place.end] : [];
  return `${placePrefix}${JSON.stringify([place.kind, place.path, ...lines])}`;
};

/** The places of new comments that are being written. */
export function typedPlaces(typed: Typed): { key: string; place: Place }[] {
  return Object.keys(typed).flatMap((key) => {
    if (!key.startsWith(placePrefix)) return [];
    const [kind, path, side, start, end] = JSON.parse(key.slice(placePrefix.length));
    if (kind === 'change') return { key, place: { kind } };
    if (kind === 'file') return { key, place: { kind, path } };
    return { key, place: { kind, path, side, start, end } };
  });
}
