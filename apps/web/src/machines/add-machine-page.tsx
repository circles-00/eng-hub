import {
  addMachineRoute,
  type Device,
  listDevicesRoute,
  listMachinesRoute,
  machineSetupRoute,
  machineUserSchema,
  readIdentityRoute,
} from '@eng/contracts';
import {
  Button,
  Command,
  Dialog,
  EmptyState,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  StatusMark,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation, useHubRequest } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspacePage } from '../shell/workspace';
import { systemName } from './machine-words';
import styles from './machines.module.css';

export function AddMachinePage() {
  const workspace = useWorkspacePage('Add machine');
  const params = { workspaceId: workspace.id };
  const devices = useQuery(hubQuery(listDevicesRoute, { params }));
  const machines = useQuery(hubQuery(listMachinesRoute, { params }));
  const added = new Set(machines.data?.machines.map(({ device }) => device));
  const [chosen, setChosen] = useState<Device>();

  return (
    <>
      <PageHeader
        title="Add machine"
        back={{
          label: 'Back to machines',
          link: <Link to="/w/$workspaceId/machines" params={params} />,
        }}
      />
      <SetupPanel workspaceId={workspace.id} />
      <Panel
        title="2. Choose the machine"
        flush
        action={
          <Button icon={RefreshCw} pending={devices.isRefetching} onClick={() => devices.refetch()}>
            Look again
          </Button>
        }
      >
        <Loaded query={devices} label="Looking at your Tailscale network">
          {({ devices }) =>
            devices.length === 0 ? (
              <EmptyState title="Tailscale knows no other device">
                Install Tailscale on the machine and sign in with the same account.
              </EmptyState>
            ) : (
              <List label="Devices on your Tailscale network">
                {devices.map((device) => (
                  <ListRow
                    key={device.name}
                    title={device.name}
                    mark={
                      device.online ? (
                        <StatusMark kind="success">Online</StatusMark>
                      ) : (
                        <StatusMark kind="off">Offline</StatusMark>
                      )
                    }
                    detail={describe(device)}
                    action={
                      !workspace.archived &&
                      device.canRunAgents &&
                      !added.has(device.name) && (
                        <Button
                          icon={Plus}
                          aria-label={`Add ${device.name}`}
                          disabled={!device.online}
                          onClick={() => setChosen(device)}
                        >
                          Add
                        </Button>
                      )
                    }
                    meta={added.has(device.name) && 'Added'}
                  />
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>
      {chosen && devices.data && (
        <AddDialog
          workspaceId={workspace.id}
          device={chosen}
          suggestedUser={devices.data.suggestedUser}
          onClose={() => setChosen(undefined)}
        />
      )}
    </>
  );
}

function describe({ isHub, canRunAgents, ...device }: Device): string {
  const system = systemName(device.system);
  if (isHub) return `${system}, runs the hub and needs no setup`;
  return canRunAgents ? system : `${system}, can't run agents`;
}

function SetupPanel({ workspaceId }: { workspaceId: string }) {
  const query = useQuery(hubQuery(machineSetupRoute, { params: { workspaceId } }));
  return (
    <Panel title="1. Run this on the machine">
      <Notice kind="warning" title="This lets the hub run commands there as you">
        Whoever gets into this hub then gets into that machine too. To take the access back, delete
        the line that ends in <code>eng-system-hub</code> from <code>~/.ssh/authorized_keys</code>.
      </Notice>
      <p>
        Open a terminal there, as the user that agents should work as, and paste all of it. It adds
        the hub's public key and prints what it changed. Running it again does no harm.
      </p>
      <Loaded query={query} label="Loading the command">
        {({ script }) => <Command label="the setup command">{script}</Command>}
      </Loaded>
    </Panel>
  );
}

const formId = 'add-machine';

interface AddDialogProps {
  workspaceId: string;
  device: Device;
  suggestedUser: string;
  onClose: () => void;
}

function AddDialog({ workspaceId, device, suggestedUser, onClose }: AddDialogProps) {
  const { name, isHub } = device;
  const navigate = useNavigate();
  const params = { workspaceId };
  const [user, setUser] = useState<string>();
  const identity = useHubRequest(readIdentityRoute);
  const add = useHubMutation(addMachineRoute, ({ id }) =>
    navigate({
      to: '/w/$workspaceId/machines/$machineId',
      params: { workspaceId, machineId: id },
    }),
  );
  const { errors, onSubmit } = useForm(z.object({ user: machineUserSchema }), (values) => {
    setUser(values.user);
    identity.mutate({ params, query: { device: name } });
  });
  const login = user && identity.data && { user, fingerprint: identity.data.fingerprint };
  const problem = identity.error ?? add.error;

  return (
    <Dialog
      title={`Add ${name}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {login || isHub ? (
            <Button
              variant="main"
              icon={Plus}
              pending={add.isPending}
              onClick={() => add.mutate({ params, body: { device: name, login: login || null } })}
            >
              {isHub ? 'Add machine' : 'It matches, add machine'}
            </Button>
          ) : (
            <Button variant="main" type="submit" form={formId} pending={identity.isPending}>
              Continue
            </Button>
          )}
        </>
      }
    >
      {isHub && (
        <p>The hub runs on this computer, so it works there directly, as the user it runs as.</p>
      )}
      {login && (
        <>
          <p>
            Compare this with the fingerprint that the setup command printed on {name}. If they
            differ, another machine may be posing as it.
          </p>
          <p className={styles.fingerprint}>
            <code>{login.fingerprint}</code>
          </p>
          <p className={layout.muted}>
            The hub remembers it and refuses to connect if it ever changes.
          </p>
        </>
      )}
      {!isHub && !login && (
        <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
          <TextField
            label="User name on that machine"
            name="user"
            defaultValue={user ?? suggestedUser}
            hint="Who you ran the setup command as."
            error={errors.user}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </form>
      )}
      {problem && <Notice kind="error" title={problem.message} />}
    </Dialog>
  );
}
