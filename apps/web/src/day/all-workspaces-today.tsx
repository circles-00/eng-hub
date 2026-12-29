import { type AllWorkspacesTodayItem, readAllWorkspacesTodayRoute } from '@eng/contracts';
import { ButtonLink, ColourSwatch, EmptyState, Notice, Panel, StatusMark } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import styles from './day.module.css';
import { sortTickets, useJiraTickets } from './jira-queries';

/** Strictly read-only overview showing ONLY counts and titles grouped by workspace (DY-8). */
export function AllWorkspacesToday({ timeZone }: { timeZone: string }) {
  const query = useQuery(hubQuery(readAllWorkspacesTodayRoute, { query: { tz: timeZone } }));

  return (
    <div className={styles.column}>
      <Notice
        kind="info"
        title="Read-only overview across all workspaces. Open a workspace to take action."
      />
      <Loaded query={query} label="Loading all workspaces overview">
        {({ workspaces }) =>
          workspaces.length === 0 ? (
            <Panel flush>
              <EmptyState title="No active workspaces" />
            </Panel>
          ) : (
            <div className={styles.column}>
              {workspaces.map((item) => (
                <ReadOnlyWorkspacePanel key={item.workspaceId} item={item} />
              ))}
            </div>
          )
        }
      </Loaded>
    </div>
  );
}

function ReadOnlyWorkspacePanel({ item }: { item: AllWorkspacesTodayItem }) {
  const params = { workspaceId: item.workspaceId };
  const jira = useJiraTickets(item.workspaceId);
  const { inProgress } = sortTickets(jira);
  return (
    <Panel>
      <div className={styles.column}>
        <div className={styles.workspaceRowHeader}>
          <div className={styles.workspaceIdentity}>
            <ColourSwatch colour={item.workspaceColour} />
            <strong>{item.workspaceName}</strong>
            {item.counts.timerRunning && item.titles.timerTicket && (
              <StatusMark kind="progress">{`Timer: ${item.titles.timerTicket}`}</StatusMark>
            )}
          </div>
          <ButtonLink link={<Link to="/w/$workspaceId/today" params={params} />}>
            Open workspace
          </ButtonLink>
        </div>

        {item.problem && <Notice kind="error" title={item.problem} />}

        {!item.damaged && (
          <dl className={styles.facts}>
            <dt>Needs you ({item.counts.needsYou})</dt>
            <dd>
              {item.titles.needsYou.length === 0 ? (
                <span className={styles.muted}>None</span>
              ) : (
                <ul className={styles.readOnlyList}>
                  {item.titles.needsYou.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>In progress{jira.loading.length === 0 && ` (${inProgress.length})`}</dt>
            <dd>
              {inProgress.length > 0 && (
                <ul className={styles.readOnlyList}>
                  {inProgress.map(({ connectionId, key, summary }) => (
                    <li key={`${connectionId}-${key}`}>{`${key}: ${summary}`}</li>
                  ))}
                </ul>
              )}
              {jira.failed.map(({ connection, error }) => (
                <StatusMark key={connection.id} kind="failure">
                  {error.message}
                </StatusMark>
              ))}
              {jira.loading.length > 0 && <span className={styles.muted}>Asking Jira</span>}
              {inProgress.length + jira.failed.length + jira.loading.length === 0 && (
                <span className={styles.muted}>None</span>
              )}
            </dd>
            <dt>Awaiting review ({item.counts.reviewsAwaiting})</dt>
            <dd>
              {inProgress && item.titles.reviewsAwaiting.length === 0 ? (
                <span className={styles.muted}>None</span>
              ) : (
                <ul className={styles.readOnlyList}>
                  {item.titles.reviewsAwaiting.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
              )}
            </dd>
          </dl>
        )}
      </div>
    </Panel>
  );
}
