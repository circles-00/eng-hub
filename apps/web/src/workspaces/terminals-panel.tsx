import {
  agentTools,
  listMcpConnectionsRoute,
  type McpConnection,
  removeMcpConnectionRoute,
  type Workspace,
} from '@eng/contracts';
import { Button, ConfirmDialog, EmptyState, List, ListRow, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus, Unplug } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo, formatDayAndTime } from '../shared/format-time';
import { ConnectTerminalDialog } from './connect-terminal-dialog';
import styles from './terminals-panel.module.css';

/** Which of the user's own terminals may use the hub's tools in this workspace. */
export function TerminalsPanel({ workspace }: { workspace: Workspace }) {
  const query = useQuery(
    hubQuery(listMcpConnectionsRoute, { params: { workspaceId: workspace.id } }),
  );
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<McpConnection>();
  const addButton = !workspace.archived && (
    <Button icon={Plus} onClick={() => setAdding(true)}>
      Connect a terminal
    </Button>
  );

  return (
    <Panel title="Terminals" flush>
      <Loaded query={query} label="Loading terminals">
        {({ connections, reachesMachines, address }) => (
          <>
            {connections.length === 0 ? (
              <EmptyState title="No terminal is connected" action={addButton || undefined}>
                Let Claude Code, Codex or Antigravity in your own terminals read the tickets,
                reviews and rules of {workspace.name}, log time and note blockers. Nothing they do
                here reaches Jira, GitHub or GitLab.
              </EmptyState>
            ) : (
              <>
                <List label="Terminals">
                  {connections.map((connection) => (
                    <ListRow
                      key={connection.id}
                      title={connection.name}
                      detail={`Connected ${formatDayAndTime(connection.createdAt)}`}
                      meta={
                        connection.lastUsedAt
                          ? `Used ${formatAgo(connection.lastUsedAt)}`
                          : 'Never used'
                      }
                      action={
                        <Button
                          variant="danger"
                          icon={Unplug}
                          aria-label={`Revoke ${connection.name}`}
                          onClick={() => setRevoking(connection)}
                        >
                          Revoke
                        </Button>
                      }
                    />
                  ))}
                </List>
                {addButton && <div className={styles.add}>{addButton}</div>}
              </>
            )}
            {!workspace.archived && (
              <p className={styles.note}>
                Agents that the hub starts with {agentTools.agy.name} don&apos;t have these tools,
                because it has no way to use them without allowing other tool servers too.
              </p>
            )}
            {!workspace.archived && !reachesMachines && (
              <p className={styles.note}>
                Only the hub&apos;s own computer can reach these tools now. Agents on your other
                machines start without them until the hub is started with HUB_ORIGIN.
              </p>
            )}
            {adding && (
              <ConnectTerminalDialog
                workspace={workspace}
                address={address}
                isLocal={!reachesMachines}
                onClose={() => setAdding(false)}
              />
            )}
          </>
        )}
      </Loaded>
      {revoking && (
        <RevokeDialog
          workspaceId={workspace.id}
          connection={revoking}
          onClose={() => setRevoking(undefined)}
        />
      )}
    </Panel>
  );
}

function RevokeDialog({
  workspaceId,
  connection: { id, name },
  onClose,
}: {
  workspaceId: string;
  connection: McpConnection;
  onClose: () => void;
}) {
  const revoke = useHubMutation(removeMcpConnectionRoute, onClose);
  return (
    <ConfirmDialog
      title={`Revoke ${name}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: 'Revoke terminal', icon: Unplug, danger: true }}
      pending={revoke.isPending}
      problem={revoke.error?.message}
      onConfirm={() => revoke.mutate({ params: { workspaceId, mcpConnectionId: id } })}
    >
      <p>
        Its token stops working at once, also in a session that is open now. This can&apos;t be
        undone, but you can connect the terminal again with a new token.
      </p>
    </ConfirmDialog>
  );
}
