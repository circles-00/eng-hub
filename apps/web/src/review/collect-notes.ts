import type { OpenChange, Remark } from '@eng/contracts';
import type { Note } from './rows';
import type { TypedPlace } from './use-typed';

/** Everything said or being written, by file. Under '' is what is about the change as a whole. */
export type Notes = ReadonlyMap<string, Note[]>;

export function collectNotes(
  { files, threads, remarks }: Pick<OpenChange, 'files' | 'threads' | 'remarks'>,
  typed: readonly TypedPlace[],
): Notes {
  const all: Note[] = [
    ...threads.map((thread): Note => ({ kind: 'thread', ...pick(thread), thread })),
    ...remarks.map((remark): Note => ({ kind: 'remark', ...pick(remark), remark })),
    ...typed.map(
      ({ key, place, begunOn }): Note => ({
        kind: 'typed',
        id: key,
        place,
        outdated: false,
        begunOn,
      }),
    ),
  ];
  const paths = new Set(files.map(({ path }) => path));
  const notes = new Map<string, Note[]>();
  for (const note of all) {
    // A file that is no longer part of the change has no place to show it.
    const path = note.place.kind !== 'change' && paths.has(note.place.path) ? note.place.path : '';
    notes.set(path, [...(notes.get(path) ?? []), note]);
  }
  return notes;
}

const pick = ({ id, place, outdated }: Pick<Remark, 'id' | 'place' | 'outdated'>) => ({
  id,
  place,
  outdated,
});

/** In the order they stand in the change: the whole change first, then file by file. */
export function inOrder(notes: Notes, files: OpenChange['files']): Note[] {
  const position = ({ place, outdated }: Note) =>
    place.kind === 'lines' && !outdated ? place.end : 0;
  return ['', ...files.map(({ path }) => path)].flatMap((path) =>
    (notes.get(path) ?? []).toSorted((a, b) => position(a) - position(b)),
  );
}

export const isUndecided = ({ author, decision, posted }: Remark) =>
  author === 'ai' && decision === 'undecided' && !posted;

/** Out of the code, and kept only in the list of dismissed ones. */
export const isDismissed = (note: Note) =>
  note.kind === 'remark' && note.remark.decision === 'dismissed' && !note.remark.posted;

export function withoutDismissed(notes: Notes): Notes {
  return new Map([...notes].map(([path, all]) => [path, all.filter((note) => !isDismissed(note))]));
}

/** The next one to decide on after this one, starting again from the top. */
export function nextUndecided(findings: readonly Remark[], id: string): Remark | undefined {
  const index = findings.findIndex((finding) => finding.id === id);
  return [...findings.slice(index + 1), ...findings.slice(0, index)].find(isUndecided);
}

export interface Counts {
  accepted: number;
  dismissed: number;
  undecided: number;
  /** Closed because someone fixed them. */
  fixed: number;
}

export const isFixed = ({ decision, fix }: Remark) =>
  decision === 'dismissed' && fix?.state === 'accepted';

/** Someone says that it is fixed, and the user has not looked yet. */
export const isToCheck = ({ decision, posted, fix }: Remark) =>
  decision !== 'dismissed' && !posted && fix?.state === 'to_check';

export function countRemarks(remarks: readonly Remark[]): Counts {
  const waiting = remarks.filter(({ posted }) => !posted);
  const count = (decision: Remark['decision']) =>
    waiting.filter((remark) => remark.decision === decision).length;
  const fixed = waiting.filter(isFixed).length;
  return {
    fixed,
    accepted: count('accepted'),
    dismissed: count('dismissed') - fixed,
    undecided: count('undecided'),
  };
}
