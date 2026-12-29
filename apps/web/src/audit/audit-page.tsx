import { type AuditAction, listAuditRoute } from '@eng/contracts';
import { Button, EmptyState, List, ListRow, Notice, PageHeader, Panel } from '@eng/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { callHub } from '../hub/call-hub';
import { Loaded } from '../hub/loaded';
import { formatDayAndTime } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
import styles from './audit-page.module.css';

const actions: Record<AuditAction, string> = {
  workspace_created: 'Created the workspace',
  workspace_renamed: 'Renamed the workspace',
  workspace_recoloured: 'Changed the colour',
  workspace_archived: 'Archived the workspace',
  workspace_restored: 'Restored the workspace',
  workspace_exported: 'Exported the workspace',
  workspace_imported: 'Imported the workspace',
  connection_saved: 'Added a connection',
  connection_replaced: 'Replaced a token',
  connection_removed: 'Removed a connection',
  project_added: 'Added a project',
  project_changed: 'Changed a project',
  project_removed: 'Removed a project',
  machine_added: 'Added a machine',
  machine_trusted: "Confirmed a machine's new identity",
  machine_checked: 'Checked a machine',
  machine_removed: 'Removed a machine',
  machine_searched: 'Looked through a folder on a machine',
  checkout_set: 'Set where a project is on a machine',
  checkout_removed: 'Forgot where a project is on a machine',
  item_added: 'Added to rules and skills',
  item_changed: 'Changed in rules and skills',
  item_removed: 'Removed from rules and skills',
  shared_item_on: 'Switched a shared item on',
  shared_item_off: 'Switched a shared item off',
  project_item_on: 'Switched an item on again for a project',
  project_item_off: 'Switched an item off for a project',
  skill_imported: 'Copied a skill from a machine',
  skill_not_imported: 'Did not copy a skill from a machine',
  library_synced: 'Sent rules and skills to a machine',
  library_not_synced: 'Did not send rules and skills to a machine',
  review_sending: 'Started posting a review',
  review_posted: 'Posted a review',
  review_partly_posted: 'Posted part of a review',
  review_not_posted: 'Did not post a review',
  review_interrupted: 'Lost contact while posting a review',
  ai_review_started: 'Started an AI review',
  ai_review_finished: 'Finished an AI review',
  ai_review_failed: 'AI review failed',
  ai_review_cancelled: 'Stopped an AI review',
  ai_review_interrupted: 'AI review stopped when the hub restarted',
  follow_up_asked: 'Asked about an AI review',
  follow_up_stopped: 'Stopped an answer about a review',
  review_settings_changed: 'Changed the AI review settings',
  ticket_status_changed: 'Changed ticket status in Jira',
  worklog_sent: 'Sent a worklog to Jira',
  worklog_updated: 'Updated a worklog in Jira',
  worklog_not_sent: 'Did not send a worklog to Jira',
  worklog_unconfirmed: 'Jira did not confirm a worklog',
  agent_started: 'Started an agent',
  agent_not_started: 'Could not start an agent',
  agent_continued: 'Continued an agent',
  agent_prompted: 'Sent a prompt to an agent',
  agent_answered: 'Answered an agent',
  agent_permitted: 'Changed what an agent may do',
  agent_interrupted: 'Interrupted an agent',
  agent_got_file: 'Gave a file to an agent',
  agent_shell_stopped: 'Stopped a background shell',
  agent_stopped: 'Stopped an agent',
  agent_removed: 'Removed an agent',
  agent_forgotten: 'Forgot an agent on a machine that is gone',
  shell_opened: 'Opened a shell',
  shell_closed: 'Closed a shell',
  terminal_connected: 'Connected a terminal',
  terminal_revoked: 'Revoked a terminal',
  tool_used: 'Used a tool of this hub',
  agent_settings_changed: 'Changed the agent settings',
  tool_usage_checked: 'Checked coding tool usage',
  calendar_added: 'Connected a calendar',
  calendar_changed: 'Changed a calendar',
  calendar_synced: 'Synced a calendar',
  calendar_removed: 'Removed a calendar',
  question_answered: 'Answered a question',
  question_dismissed: 'Dismissed a question',
  redmine_issue_created: 'Created an issue in Redmine',
  redmine_time_pushed: 'Pushed time entries to Redmine',
  redmine_time_pulled: 'Imported time entries from Redmine',
  redmine_settings_changed: 'Changed Redmine defaults',
};

export function AuditPage() {
  const { id: workspaceId } = useWorkspacePage('Audit log');
  const query = useInfiniteQuery({
    queryKey: [listAuditRoute.path, workspaceId],
    queryFn: ({ pageParam, signal }) =>
      callHub(listAuditRoute, { params: { workspaceId }, query: { before: pageParam } }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ older }) => older,
    select: ({ pages }) => pages.flatMap(({ entries }) => entries),
  });

  return (
    <>
      <PageHeader title="Audit log" />
      <Panel flush>
        <Loaded query={query} label="Loading the audit log">
          {(entries) =>
            entries.length === 0 ? (
              <EmptyState title="Nothing has happened yet" />
            ) : (
              <List label="Audit log">
                {entries.map(({ id, action, subject, at }) => (
                  <ListRow
                    key={id}
                    title={actions[action]}
                    detail={subject}
                    meta={<time dateTime={at}>{formatDayAndTime(at)}</time>}
                  />
                ))}
              </List>
            )
          }
        </Loaded>
        {query.hasNextPage && (
          <div className={styles.older}>
            {query.isFetchNextPageError && <Notice kind="error" title={query.error.message} />}
            <Button pending={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
              Show older
            </Button>
          </div>
        )}
      </Panel>
    </>
  );
}
