import type { AuditAction, ConnectionService } from '@eng/contracts';
import { blob, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const connections = sqliteTable('connections', {
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  service: text().$type<ConnectionService>().notNull(),
  label: text().notNull(),
});

export const secrets = sqliteTable('secrets', {
  id: text().primaryKey(),
  sealed: blob({ mode: 'buffer' }).notNull(),
});

export const auditEntries = sqliteTable('audit_entries', {
  id: integer().primaryKey({ autoIncrement: true }),
  at: text().notNull(),
  action: text().$type<AuditAction>().notNull(),
  subject: text().notNull(),
});
