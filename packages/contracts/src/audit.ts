import { z } from 'zod';
import type { RouteContract } from './route';

const auditActionSchema = z.enum([
  'workspace_created',
  'workspace_renamed',
  'workspace_recoloured',
  'workspace_archived',
  'workspace_restored',
  'workspace_exported',
  'workspace_imported',
  'connection_saved',
  'connection_replaced',
  'connection_removed',
  'project_added',
  'project_changed',
  'project_removed',
  'machine_added',
  'machine_trusted',
  'machine_checked',
  'machine_removed',
  'machine_searched',
  'checkout_set',
  'checkout_removed',
  'item_added',
  'item_changed',
  'item_removed',
  'shared_item_on',
  'shared_item_off',
  'project_item_on',
  'project_item_off',
  'skill_imported',
  'skill_not_imported',
  'library_synced',
  'library_not_synced',
  'review_sending',
  'review_posted',
  'review_partly_posted',
  'review_not_posted',
  'review_interrupted',
  'ai_review_started',
  'ai_review_finished',
  'ai_review_failed',
  'ai_review_cancelled',
  'ai_review_interrupted',
  'follow_up_asked',
  'follow_up_stopped',
  'review_settings_changed',
  'ticket_status_changed',
  // Nothing records these any more. Older entries still have them.
  'worklog_sent',
  'worklog_updated',
  'worklog_not_sent',
  'worklog_unconfirmed',
  'agent_started',
  'agent_not_started',
  'agent_continued',
  'agent_prompted',
  'agent_answered',
  'agent_permitted',
  'agent_interrupted',
  'agent_got_file',
  'agent_shell_stopped',
  'agent_stopped',
  'agent_removed',
  'agent_forgotten',
  'shell_opened',
  'shell_closed',
  'terminal_connected',
  'terminal_revoked',
  'tool_used',
  'agent_settings_changed',
  'tool_usage_checked',
  'calendar_added',
  'calendar_changed',
  'calendar_synced',
  'calendar_removed',
  'question_answered',
  'question_dismissed',
  'redmine_issue_created',
  'redmine_time_pushed',
  'redmine_time_pulled',
  'redmine_settings_changed',
]);

export type AuditAction = z.infer<typeof auditActionSchema>;

const auditEntrySchema = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  action: auditActionSchema,
  /** What it was done to, in words the user knows. Never a secret. */
  subject: z.string(),
});

export type AuditEntry = z.infer<typeof auditEntrySchema>;

const auditPageSchema = z.object({
  /** Newest first. */
  entries: z.array(auditEntrySchema),
  /** Pass it as `before` to get older entries. Null when there are none. */
  older: z.string().nullable(),
});

export type AuditPage = z.infer<typeof auditPageSchema>;

export const listAuditRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/audit',
  query: z.object({
    before: z
      .string()
      .regex(/^\d{1,15}$/, 'Not a place in the log.')
      .optional(),
  }),
  response: auditPageSchema,
} as const satisfies RouteContract;
