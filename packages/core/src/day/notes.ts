import type { DayNote, DayNoteKind } from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { StoredDayNote } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

export function listDayNotes(
  workspace: WorkspaceContext,
  options: { includeResolved?: boolean } = {},
): DayNote[] {
  const all = workspace.dayNotes.list();
  const filtered = options.includeResolved ? all : all.filter((note) => note.resolvedAt === null);
  return [...filtered].sort(compareNotes);
}

export function addDayNote(
  workspace: WorkspaceContext,
  clock: Clock,
  input: {
    kind: DayNoteKind;
    text: string;
    ticketKey?: string | null | undefined;
    person?: string | null | undefined;
    followUpDate?: string | null | undefined;
  },
): Result<DayNote> {
  const note: StoredDayNote = {
    id: newId(),
    kind: input.kind,
    text: input.text.trim(),
    ticketKey: input.ticketKey ? input.ticketKey.trim().toUpperCase() : null,
    person: input.person ? input.person.trim() : null,
    followUpDate: input.followUpDate ?? null,
    resolvedAt: null,
    createdAt: clock.now().toISOString(),
  };
  workspace.dayNotes.save(note);
  return done(note);
}

export function changeDayNote(
  workspace: WorkspaceContext,
  clock: Clock,
  noteId: string,
  patch: {
    kind?: DayNoteKind | undefined;
    text?: string | undefined;
    ticketKey?: string | null | undefined;
    person?: string | null | undefined;
    followUpDate?: string | null | undefined;
    resolved?: boolean | undefined;
  },
): Result<DayNote> {
  const existing = workspace.dayNotes.find(noteId);
  if (!existing) return refused('not_found', 'This item does not exist in this workspace.');

  const resolvedAt =
    patch.resolved === undefined
      ? existing.resolvedAt
      : patch.resolved
        ? (existing.resolvedAt ?? clock.now().toISOString())
        : null;

  const updated: StoredDayNote = {
    ...existing,
    kind: patch.kind ?? existing.kind,
    text: patch.text !== undefined ? patch.text.trim() : existing.text,
    ticketKey:
      patch.ticketKey !== undefined
        ? patch.ticketKey
          ? patch.ticketKey.trim().toUpperCase()
          : null
        : existing.ticketKey,
    person:
      patch.person !== undefined ? (patch.person ? patch.person.trim() : null) : existing.person,
    followUpDate: patch.followUpDate !== undefined ? patch.followUpDate : existing.followUpDate,
    resolvedAt,
  };
  workspace.dayNotes.save(updated);
  return done(updated);
}

export function removeDayNote(workspace: WorkspaceContext, noteId: string): Result<{ done: true }> {
  const existing = workspace.dayNotes.find(noteId);
  if (!existing) return refused('not_found', 'This item does not exist in this workspace.');
  workspace.dayNotes.remove(noteId);
  return done({ done: true });
}

function compareNotes(a: StoredDayNote, b: StoredDayNote): number {
  // Open items before resolved items.
  if ((a.resolvedAt === null) !== (b.resolvedAt === null)) {
    return a.resolvedAt === null ? -1 : 1;
  }
  // Items with a follow-up date first, earliest date first.
  if (a.followUpDate && b.followUpDate && a.followUpDate !== b.followUpDate) {
    return a.followUpDate.localeCompare(b.followUpDate);
  }
  if (Boolean(a.followUpDate) !== Boolean(b.followUpDate)) {
    return a.followUpDate ? -1 : 1;
  }
  return b.createdAt.localeCompare(a.createdAt);
}
