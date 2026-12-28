import type { Remark } from '@eng/contracts';
import type { Note } from './rows';

export type FindingNote = Note & { kind: 'remark'; remark: Remark };

/** Active AI findings that can be sent to an agent to fix. */
export function fixableFindingNotes(notes: readonly Note[]): FindingNote[] {
  return notes.filter(
    (note): note is FindingNote =>
      note.kind === 'remark' && note.remark.author === 'ai' && note.remark.decision !== 'dismissed',
  );
}

/** With Shift held, every finding from the last one pressed to this one follows it. */
export function toggleFindingSelection(
  selected: ReadonlySet<string>,
  ids: readonly string[],
  id: string,
  from: string | undefined,
): Set<string> {
  const next = new Set(selected);
  const isOn = !selected.has(id);
  const [start = 0, end = 0] = [ids.indexOf(from ?? id), ids.indexOf(id)].sort((a, b) => a - b);
  const range = start < 0 ? [id] : ids.slice(start, end + 1);
  for (const each of range) isOn ? next.add(each) : next.delete(each);
  return next;
}

/** Keeps selected IDs in review order and drops any finding that left the active list. */
export function selectedFindingIds(
  selected: ReadonlySet<string>,
  fixableIds: readonly string[],
): string[] {
  return fixableIds.filter((id) => selected.has(id));
}
