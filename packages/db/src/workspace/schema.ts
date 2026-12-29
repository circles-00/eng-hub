import type { AuditAction, ConnectionCheck, ConnectionService, Project } from '@eng/contracts';
import type {
  StoredAgent,
  StoredAgentSettings,
  StoredAiReview,
  StoredCalendar,
  StoredCalendarEvent,
  StoredChange,
  StoredDayNote,
  StoredDetail,
  StoredDiff,
  StoredFollowUpThread,
  StoredItem,
  StoredLists,
  StoredMachine,
  StoredMcpConnection,
  StoredProjectItem,
  StoredPrompt,
  StoredRedmineLink,
  StoredRedmineSettings,
  StoredRemark,
  StoredReviewSettings,
  StoredSubmission,
  StoredTimeEntry,
  StoredToolUsageRecord,
  StoredUserQuestion,
  StoredViewedFile,
} from '@eng/core';
import { blob, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { records } from '../record-columns';

export const connections = sqliteTable('connections', {
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  service: text().$type<ConnectionService>().notNull(),
  label: text().notNull(),
  address: text(),
  email: text(),
  lastCheck: text('last_check', { mode: 'json' }).$type<ConnectionCheck>(),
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

function changeRecords<Item>() {
  return { ...records<Item>(), changeId: text('change_id').notNull() };
}

export const machines = sqliteTable('machines', records<StoredMachine>());
export const library = sqliteTable('library', records<StoredItem>());
export const sharedItemsOn = sqliteTable('shared_items_on', records<{ id: string }>());
export const projectLibrary = sqliteTable('project_library', records<StoredProjectItem>());
export const mcpConnections = sqliteTable('mcp_connections', records<StoredMcpConnection>());
export const userQuestions = sqliteTable('user_questions', records<StoredUserQuestion>());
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
export const aiReviews = sqliteTable('ai_reviews', changeRecords<StoredAiReview>(), (table) => [
  index('ai_reviews_change').on(table.changeId),
]);
export const followUps = sqliteTable(
  'follow_ups',
  changeRecords<StoredFollowUpThread>(),
  (table) => [index('follow_ups_change').on(table.changeId)],
);
export const reviewSettings = sqliteTable('review_settings', records<StoredReviewSettings>());
export const agentSettings = sqliteTable('agent_settings', records<StoredAgentSettings>());
export const toolUsage = sqliteTable('tool_usage', records<StoredToolUsageRecord>());
export const calendars = sqliteTable('calendars', records<StoredCalendar>());
export const calendarEvents = sqliteTable('calendar_events', records<StoredCalendarEvent>());
export const timeEntries = sqliteTable('time_entries', records<StoredTimeEntry>());
export const removedTimeEntries = sqliteTable('removed_time_entries', records<{ id: string }>());
export const dayNotes = sqliteTable('day_notes', records<StoredDayNote>());
export const redmineSettings = sqliteTable('redmine_settings', records<StoredRedmineSettings>());
export const redmineLinks = sqliteTable('redmine_links', records<StoredRedmineLink>());
export const agents = sqliteTable('agents', records<StoredAgent>());
export const prompts = sqliteTable('prompts', records<StoredPrompt>());
