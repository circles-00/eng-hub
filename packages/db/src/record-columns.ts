import { integer, text } from 'drizzle-orm/sqlite-core';

/** Read and written whole, so each is one JSON value beside the columns it is found by. */
export function records<Item>() {
  return {
    position: integer().primaryKey({ autoIncrement: true }),
    id: text().notNull().unique(),
    item: text({ mode: 'json' }).$type<Item>().notNull(),
  };
}
