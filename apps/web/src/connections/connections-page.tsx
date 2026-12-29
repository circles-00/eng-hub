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
  ExternalLink,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  StatusMark,
} from '@eng/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PlugZap, Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { callHub } from '../hub/call-hub';
import { Loaded } from '../hub/loaded';
import { hubQuery, slowMs, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import layout from '../shared/layout.module.css';
import { useWorkspacePage } from '../shell/workspace';
import { AddConnectionDialog } from './add-connection-dialog';
import styles from './connections-page.module.css';
import { RedmineDefaultsDialog } from './redmine-defaults-dialog';
import { ReplaceTokenDialog } from './replace-token-dialog';
import { serviceNames } from './services';

type Open =
  { dialog: 'add' } | { dialog: 'replace' | 'remove' | 'defaults'; connection: Connection };

export function ConnectionsPage() {
  const workspace = useWorkspacePage('Connections');
  const query = useQuery(hubQuery(listConnectionsRoute, { params: { workspaceId: workspace.id } }));
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  const check = useMutation({
    mutationFn: ({ id }: Connection) =>
      callHub(
        checkConnectionRoute,
        { params: { workspaceId: workspace.id, connectionId: id } },
        undefined,
        slowMs,
      ),
    // The list says how it went, also when it failed.
    onSettled: () => query.refetch(),
  });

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
      {check.error && (
        <Notice kind="error" title={`${check.variables?.label} does not work`}>
          {check.error.message}
        </Notice>
      )}
      <Panel flush>
        <Loaded query={query} label="Loading connections">
          {({ connections }) =>
            connections.length === 0 ? (
              <EmptyState title="Nothing is connected yet" action={addButton}>
                Add a token for GitHub, GitLab, Jira or Redmine. Only {workspace.name} can use it.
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
                        {connection.address && (
                          <ExternalLink href={connection.address}>
                            {new URL(connection.address).host}
                          </ExternalLink>
                        )}
                        {connection.email && <span>{connection.email}</span>}
                        <ConnectionStatus {...connection} />
                      </span>
                    }
                    action={
                      !workspace.archived && (
                        <div className={layout.actions}>
                          {connection.service === 'redmine' &&
                            connection.status !== 'unreadable' && (
                              <Button
                                icon={SlidersHorizontal}
                                aria-label={`Defaults for ${connection.label}`}
                                onClick={() => setOpen({ dialog: 'defaults', connection })}
                              >
                                Defaults
                              </Button>
                            )}
                          {connection.status !== 'unreadable' && (
                            <Button
                              icon={PlugZap}
                              aria-label={`Check ${connection.label}`}
                              pending={check.isPending && check.variables.id === connection.id}
                              onClick={() => check.mutate(connection)}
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
      {open?.dialog === 'defaults' && (
        <RedmineDefaultsDialog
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

function ConnectionStatus({ status, lastCheck }: Connection) {
  const ago = lastCheck && formatAgo(lastCheck.at);
  return (
    <span aria-live="polite">
      {status === 'unreadable' && (
        <StatusMark kind="attention">Token can't be read, replace it</StatusMark>
      )}
      {status === 'not_checked' && <StatusMark kind="idle">Not checked yet</StatusMark>}
      {status === 'works' && (
        <StatusMark kind="success">{`Signed in as ${lastCheck?.account}, checked ${ago}`}</StatusMark>
      )}
      {status === 'failed' && <StatusMark kind="failure">{`Check failed ${ago}`}</StatusMark>}
    </span>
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
