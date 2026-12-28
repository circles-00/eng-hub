import type { ChangeRecords, Records } from '@eng/core';
import { asc, eq, type SQL } from 'drizzle-orm';
import type { OpenDatabase } from '../open-database';
import type { projects, remarks } from './schema';

type RecordTable = typeof projects;
type ChangeRecordTable = typeof remarks;

/** `Item` is what the table was declared with, which Drizzle can't follow through a parameter. */
export function openRecords<Item extends { id: string }>(
  db: OpenDatabase,
  table: { $inferSelect: { item: Item } },
): Records<Item> {
  const columns = table as unknown as RecordTable;
  const read = (where?: SQL) =>
    db
      .select({ item: columns.item })
      .from(columns)
      .where(where)
      .orderBy(asc(columns.position))
      .all()
      .map(({ item }) => item as unknown as Item);
  return {
    list: () => read(),
    find: (id) => read(eq(columns.id, id))[0],
    save: (item) => save(db, columns, { id: item.id, item }),
    remove: (id) => void db.delete(columns).where(eq(columns.id, id)).run(),
  };
}

export function openChangeRecords<Item extends { id: string; changeId: string }>(
  db: OpenDatabase,
  table: { $inferSelect: { item: Item } },
): ChangeRecords<Item> {
  const columns = table as unknown as ChangeRecordTable;
  return {
    ...openRecords(db, table),
    save: (item) => save(db, columns, { id: item.id, changeId: item.changeId, item }),
    listFor: (changeId) =>
      db
        .select({ item: columns.item })
        .from(columns)
        .where(eq(columns.changeId, changeId))
        .orderBy(asc(columns.position))
        .all()
        .map(({ item }) => item as unknown as Item),
  };
}

function save(db: OpenDatabase, table: RecordTable | ChangeRecordTable, row: object): void {
  const values = row as RecordTable['$inferInsert'];
  db.insert(table as RecordTable)
    .values(values)
    .onConflictDoUpdate({ target: table.id, set: { item: values.item } })
    .run();
}
