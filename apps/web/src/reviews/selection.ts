import type { Change } from '@eng/contracts';

/** With Shift held, everything from the last one pressed to this one follows it. */
export function select(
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

/** All of them, or none if all were selected. */
export function selectGroup(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  const isOn = ids.some((id) => !selected.has(id));
  for (const id of ids) isOn ? next.add(id) : next.delete(id);
  return next;
}

export function olderThan(changes: readonly Change[], days: number, now = Date.now()): string[] {
  const limit = now - days * 24 * 60 * 60_000;
  return changes.filter(({ createdAt }) => Date.parse(createdAt) < limit).map(({ id }) => id);
}
