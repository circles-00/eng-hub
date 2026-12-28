import { type Connection, listConnectionsRoute, removeConnectionRoute } from '@eng/contracts';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  List,
  ListRow,
  PageHeader,
  Panel,
  StatusMark,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspacePage } from '../shell/workspace';
import { AddConnectionDialog } from './add-connection-dialog';
import styles from './connections-page.module.css';
import { ReplaceTokenDialog } from './replace-token-dialog';
import { serviceNames } from './services';

type Open = { dialog: 'add' } | { dialog: 'replace' | 'remove'; connection: Connection };

export function ConnectionsPage() {
  const workspace = useWorkspacePage('Connections');
  const query = useQuery(hubQuery(listConnectionsRoute, { params: { workspaceId: workspace.id } }));
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);

  const addButton = !workspace.archived && (
    <Button variant="main" icon={Plus} onClick={() => setOpen({ dialog: 'add' })}>
      Add connection
    </Button>
  );

  return (
    <>
      <PageHeader title="Connections">
        {query.data && query.data.connections.length > 0 && addButton}
      </PageHeader>
      <Panel flush>
        <Loaded query={query} label="Loading connections">
          {({ connections }) =>
            connections.length === 0 ? (
              <EmptyState title="Nothing is connected yet" action={addButton}>
                Add a token for GitHub, GitLab or Jira. Only {workspace.name} can use it.
              </EmptyState>
            ) : (
              <List label="Connections">
                {connections.map((connection) => (
                  <ListRow
                    key={connection.id}
                    title={connection.label}
                    detail={
                      <span className={styles.detail}>
                        {serviceNames[connection.service]}
                        <ConnectionStatus status={connection.status} />
                      </span>
                    }
                    action={
                      !workspace.archived && (
                        <div className={layout.actions}>
                          <Button
                            icon={RefreshCw}
                            aria-label={`Replace token of ${connection.label}`}
                            onClick={() => setOpen({ dialog: 'replace', connection })}
                          >
                            Replace token
                          </Button>
                          <Button
                            variant="danger"
                            icon={Trash2}
                            aria-label={`Remove ${connection.label}`}
                            onClick={() => setOpen({ dialog: 'remove', connection })}
                          >
                            Remove
                          </Button>
                        </div>
                      )
                    }
                  />
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>
      {open?.dialog === 'add' && <AddConnectionDialog workspace={workspace} onClose={close} />}
      {open?.dialog === 'replace' && (
        <ReplaceTokenDialog
          workspaceId={workspace.id}
          connection={open.connection}
          onClose={close}
        />
      )}
      {open?.dialog === 'remove' && (
        <RemoveConnectionDialog
          workspaceId={workspace.id}
          connection={open.connection}
          onClose={close}
        />
      )}
    </>
  );
}

function ConnectionStatus({ status }: Pick<Connection, 'status'>) {
  return status === 'not_checked' ? (
    <StatusMark kind="idle">Not checked yet</StatusMark>
  ) : (
    <StatusMark kind="attention">Token can't be read, replace it</StatusMark>
  );
}

function RemoveConnectionDialog({
  workspaceId,
  connection: { id, label, service },
  onClose,
}: {
  workspaceId: string;
  connection: Connection;
  onClose: () => void;
}) {
  const remove = useHubMutation(removeConnectionRoute, onClose);
  return (
    <ConfirmDialog
      title={`Remove ${label}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: 'Remove connection', icon: Trash2, danger: true }}
      pending={remove.isPending}
      problem={remove.error?.message}
      onConfirm={() => remove.mutate({ params: { workspaceId, connectionId: id } })}
    >
      <p>
        The hub deletes this {serviceNames[service]} token for good. The token itself stays valid
        until you revoke it in {serviceNames[service]}.
      </p>
    </ConfirmDialog>
  );
}
