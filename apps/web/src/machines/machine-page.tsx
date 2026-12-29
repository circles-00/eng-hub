import {
  checkMachineRoute,
  listMachinesRoute,
  type Machine,
  removeMachineRoute,
  syncLibraryRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  Command,
  ConfirmDialog,
  EmptyState,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  StatusMark,
  Link as TextLink,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { RefreshCw, Send, SquareTerminal, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FixWithAgentButton } from '../agents/fix-with-agent-button';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import layout from '../shared/layout.module.css';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { CheckoutsPanel } from './checkouts-panel';
import { IdentityPanel } from './identity-panel';
import { OnlineMark, PartMark, partNames, systemName } from './machine-words';
import styles from './machines.module.css';
import { ReviewToolsPanel } from './review-tools-panel';

export function MachinePage() {
  const { machineId } = useParams({ from: '/w/$workspaceId/data/machines/$machineId' });
  const { id: workspaceId } = useWorkspace();
  const query = useQuery(hubQuery(listMachinesRoute, { params: { workspaceId } }));
  const machine = query.data?.machines.find(({ id }) => id === machineId);
  useWorkspacePage(machine?.device ?? 'Machine');

  return (
    <>
      <PageHeader
        title={machine?.device ?? 'Machine'}
        detail={machine && <OnlineMark online={machine.online} />}
        back={{
          label: 'Back to machines',
          link: <Link to="/w/$workspaceId/machines" params={{ workspaceId }} />,
        }}
      >
        <ButtonLink
          icon={SquareTerminal}
          link={
            <Link
              to="/w/$workspaceId/machines/$machineId/terminals"
              params={{ workspaceId, machineId }}
            />
          }
        >
          Terminals
        </ButtonLink>
      </PageHeader>
      {machine ? (
        <MachineDetails key={machine.id} machine={machine} />
      ) : (
        <Panel flush>
          <Loaded query={query} label="Loading the machine">
            {() => (
              <EmptyState title="This machine is not in this workspace">
                It may have been removed.
              </EmptyState>
            )}
          </Loaded>
        </Panel>
      )}
    </>
  );
}

function MachineDetails({ machine }: { machine: Machine }) {
  return (
    <>
      <ReadinessPanel machine={machine} />
      <ReviewToolsPanel machine={machine} />
      <LibraryPanel machine={machine} />
      <CheckoutsPanel machine={machine} />
      <PlacePanel machine={machine} />
      {machine.login && <IdentityPanel machine={machine} login={machine.login} />}
      <RemovePanel machine={machine} />
    </>
  );
}

function ReadinessPanel({ machine }: { machine: Machine }) {
  const { id, check } = machine;
  const { id: workspaceId, archived } = useWorkspace();
  const run = useHubMutation(checkMachineRoute);
  const { mutate } = run;
  const isNew = check === null && !archived;

  // One that was just added is checked at once.
  useEffect(() => {
    if (isNew) mutate({ params: { workspaceId, machineId: id } });
  }, [isNew, mutate, workspaceId, id]);

  return (
    <Panel
      title="Readiness"
      flush
      action={
        !archived && (
          <Button
            variant="main"
            icon={RefreshCw}
            pending={run.isPending}
            onClick={() => mutate({ params: { workspaceId, machineId: id } })}
          >
            {check ? 'Check again' : 'Check now'}
          </Button>
        )
      }
    >
      {run.error && <Notice kind="error" title={run.error.message} />}
      {check ? (
        <List label="What agents need on this machine">
          {check.parts.map((part) => (
            <ListRow
              key={part.part}
              title={partNames[part.part]}
              mark={<PartMark state={part.state} />}
              detail={part.version ? `Version ${part.version}` : undefined}
              meta={part.path}
            >
              {part.problem && (
                <div className={styles.fix}>
                  <p>{part.problem}</p>
                  {part.command && (
                    <Command label={`the command that fixes ${partNames[part.part]}`}>
                      {part.command}
                    </Command>
                  )}
                  {part.part !== 'ssh' && part.part !== 'runner' && part.state !== 'signed_out' && (
                    <div>
                      <FixWithAgentButton
                        machine={machine}
                        toolName={partNames[part.part]}
                        problem={part.problem}
                        commandHint={part.command}
                      />
                    </div>
                  )}
                </div>
              )}
            </ListRow>
          ))}
        </List>
      ) : (
        <EmptyState title={run.isPending ? 'Checking this machine' : 'Not checked yet'}>
          The hub looks for SSH, Git, the agent runner and Claude.
        </EmptyState>
      )}
      {check && <p className={styles.checked}>Checked {formatAgo(check.at)}</p>}
    </Panel>
  );
}

function LibraryPanel({ machine: { id, device, library } }: { machine: Machine }) {
  const { id: workspaceId, archived } = useWorkspace();
  const params = { workspaceId };
  const send = useHubMutation(syncLibraryRoute);
  return (
    <Panel title="Rules and skills">
      {library ? (
        <StatusMark kind={library.current ? 'success' : 'attention'}>
          {library.current
            ? `Up to date, sent ${formatAgo(library.at)}`
            : `Changed here since they were sent ${formatAgo(library.at)}`}
        </StatusMark>
      ) : (
        <StatusMark kind="idle">Not sent yet</StatusMark>
      )}
      <p>
        Agents on {device} use a copy of this workspace's{' '}
        <TextLink>
          <Link to="/w/$workspaceId/library" params={params}>
            rules and skills
          </Link>
        </TextLink>{' '}
        with what each project changes. New ones get the latest first. Your own Claude settings
        there are never changed.
      </p>
      {send.error && <Notice kind="error" title={send.error.message} />}
      {!archived && (
        <div className={layout.actions}>
          <Button
            icon={Send}
            pending={send.isPending}
            onClick={() => send.mutate({ params: { ...params, machineId: id } })}
          >
            {library ? 'Send again' : 'Send rules and skills'}
          </Button>
        </div>
      )}
    </Panel>
  );
}

function PlacePanel({ machine: { login, folder, claudeFolder, system } }: { machine: Machine }) {
  return (
    <Panel title="Where things are">
      <dl className={styles.facts}>
        <dt>User</dt>
        <dd>{login ? login.user : 'The one that the hub runs as'}</dd>
        <dt>System</dt>
        <dd>{systemName(system)}</dd>
        <dt>This workspace's folder</dt>
        <dd>
          <code>{folder}</code>
        </dd>
        <dt>Claude's settings and sign-in</dt>
        <dd>
          <code>{claudeFolder}</code>
        </dd>
      </dl>
      <p className={layout.muted}>
        Workspaces on the same machine never share these. They run as the same user though, so an
        agent could still read another workspace's files. Use separate machines or users where that
        matters.
      </p>
    </Panel>
  );
}

function RemovePanel({ machine: { id, device, folder, login } }: { machine: Machine }) {
  const { id: workspaceId, name, archived } = useWorkspace();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const remove = useHubMutation(removeMachineRoute, () =>
    navigate({ to: '/w/$workspaceId/machines', params: { workspaceId } }),
  );
  if (archived) return null;

  return (
    <Panel title="Remove">
      <p>The hub forgets this machine in {name}. Other workspaces keep it.</p>
      <div className={layout.actions}>
        <Button
          variant="danger"
          icon={Trash2}
          onClick={() => {
            remove.reset();
            setAsking(true);
          }}
        >
          Remove machine
        </Button>
      </div>
      <ConfirmDialog
        title={`Remove ${device} from ${name}?`}
        open={asking}
        onOpenChange={setAsking}
        confirm={{ label: 'Remove machine', icon: Trash2, danger: true }}
        pending={remove.isPending}
        problem={remove.error?.message}
        onConfirm={() => remove.mutate({ params: { workspaceId, machineId: id } })}
      >
        <p>
          The hub forgets it, and where projects are on it. Nothing on {device} is deleted:{' '}
          <code>{folder}</code> stays. You can add the machine again.
        </p>
        {login && (
          <p>
            {device} still lets the hub in. To end that, delete the line that ends in{' '}
            <code>eng-system-hub</code> from <code>~/.ssh/authorized_keys</code> there.
          </p>
        )}
      </ConfirmDialog>
    </Panel>
  );
}
