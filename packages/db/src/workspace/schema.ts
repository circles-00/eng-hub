import type { AuditAction, ConnectionService, Project } from '@eng/contracts';
import type {
  StoredChange,
  StoredDetail,
  StoredDiff,
  StoredLists,
  StoredMachine,
  StoredRemark,
  StoredSubmission,
  StoredViewedFile,
} from '@eng/core';
import { blob, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const connections = sqliteTable('connections', {
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  service: text().$type<ConnectionService>().notNull(),
  label: text().notNull(),
  address: text(),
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

/** Read and written whole, so each is one JSON value beside the columns it is found by. */
function records<Item>() {
  return {
    position: integer().primaryKey({ autoIncrement: true }),
    id: text().notNull().unique(),
    item: text({ mode: 'json' }).$type<Item>().notNull(),
  };
}

function changeRecords<Item>() {
  return { ...records<Item>(), changeId: text('change_id').notNull() };
}

export const machines = sqliteTable('machines', records<StoredMachine>());
export const projects = sqliteTable('projects', records<Project>());
export const changes = sqliteTable('changes', records<StoredChange>());
export const changeLists = sqliteTable('change_lists', records<StoredLists>());
export const details = sqliteTable('change_details', changeRecords<StoredDetail>(), (table) => [
  index('change_details_change').on(table.changeId),
]);
export const diffs = sqliteTable('diffs', changeRecords<StoredDiff>(), (table) => [
  index('diffs_change').on(table.changeId),
]);
export const remarks = sqliteTable('remarks', changeRecords<StoredRemark>(), (table) => [
  index('remarks_change').on(table.changeId),
]);
export const viewedFiles = sqliteTable(
  'viewed_files',
  changeRecords<StoredViewedFile>(),
  (table) => [index('viewed_files_change').on(table.changeId)],
);
export const submissions = sqliteTable(
  'submissions',
  changeRecords<StoredSubmission>(),
  (table) => [index('submissions_change').on(table.changeId)],
);
