import {
  type Connection,
  checkConnectionRoute,
  listConnectionsRoute,
  removeConnectionRoute,
} from '@eng/contracts';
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
import { CheckCircle2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation, useHubRequest } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspacePage } from '../shell/workspace';
import { AddConnectionDialog } from './add-connection-dialog';
import styles from './connections-page.module.css';
import { ReplaceTokenDialog } from './replace-token-dialog';
import { serviceNames } from './services';

type Open = { dialog: 'add' } | { dialog: 'replace' | 'remove'; connection: Connection };
type CheckResult = { ok: true; account: string } | { ok: false; message: string };

export function ConnectionsPage() {
  const workspace = useWorkspacePage('Connections');
  const query = useQuery(hubQuery(listConnectionsRoute, { params: { workspaceId: workspace.id } }));
  const check = useHubRequest(checkConnectionRoute);
  const [checked, setChecked] = useState<Record<string, CheckResult>>({});
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);

  function verify(connection: Connection) {
    setCheckingId(connection.id);
    check.mutate(
      { params: { workspaceId: workspace.id, connectionId: connection.id } },
      {
        onSuccess: ({ account }) => {
          setChecked((prev) => ({ ...prev, [connection.id]: { ok: true, account } }));
          setCheckingId(null);
        },
        onError: (error) => {
          setChecked((prev) => ({
            ...prev,
            [connection.id]: { ok: false, message: error.message },
          }));
          setCheckingId(null);
        },
      },
    );
  }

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
                {connections.map((connection) => {
                  const result = checked[connection.id];
                  return (
                    <ListRow
                      key={connection.id}
                      title={connection.label}
                      detail={
                        <span className={styles.detail}>
                          <span>
                            {serviceNames[connection.service]}
                            {connection.address ? ` · ${connection.address}` : ''}
                            {connection.email ? ` · ${connection.email}` : ''}
                          </span>
                          <ConnectionStatus status={connection.status} result={result} />
                        </span>
                      }
                      action={
                        !workspace.archived && (
                          <div className={layout.actions}>
                            {connection.status !== 'unreadable' && (
                              <Button
                                icon={CheckCircle2}
                                pending={checkingId === connection.id}
                                aria-label={`Check ${connection.label}`}
                                onClick={() => verify(connection)}
                              >
                                Check
                              </Button>
                            )}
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
                  );
                })}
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

function ConnectionStatus({
  status,
  result,
}: Pick<Connection, 'status'> & { result?: CheckResult | undefined }) {
  if (status === 'unreadable') {
    return <StatusMark kind="attention">Token can't be read, replace it</StatusMark>;
  }
  if (result?.ok) {
    return <StatusMark kind="success">{`Connected as ${result.account}`}</StatusMark>;
  }
  if (result && !result.ok) {
    return <StatusMark kind="failure">{result.message}</StatusMark>;
  }
  return <StatusMark kind="idle">Not checked yet</StatusMark>;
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
