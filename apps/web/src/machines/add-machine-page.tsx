import {
  addMachineRoute,
  type Device,
  deviceNameSchema,
  machineSetupRoute,
  machineUserSchema,
  readIdentityRoute,
} from '@eng/contracts';
import { Button, Command, Dialog, EmptyState, Notice, PageHeader, Panel, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation, useHubRequest } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspacePage } from '../shell/workspace';
import { DeviceList, NetworkNotices } from './device-list';
import styles from './machines.module.css';
import { useDevices } from './use-devices';

export function AddMachinePage() {
  const workspace = useWorkspacePage('Add machine');
  const params = { workspaceId: workspace.id };
  const { query, error, isLooking, lookAgain } = useDevices(workspace.id, !workspace.archived);
  const { device: asked } = useSearch({ from: '/w/$workspaceId/data/machines/add' });
  const navigate = useNavigate();
  const [picked, setPicked] = useState<Pick<Device, 'name' | 'isHub'>>();
  const chosen = picked ?? (asked && !workspace.archived ? findDevice(asked) : undefined);

  /** One that was found on the page before can be gone from the list. */
  function findDevice(name: string) {
    const device = query.data?.devices.find((each) => each.name === name);
    return device?.added ? undefined : (device ?? { name, isHub: false });
  }

  function close() {
    setPicked(undefined);
    if (asked) void navigate({ to: '.', search: {}, replace: true });
  }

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
          <Button icon={RefreshCw} pending={isLooking} onClick={lookAgain}>
            {isLooking ? 'Looking' : 'Look again'}
          </Button>
        }
      >
        <Loaded query={query} label="Looking for your devices">
          {(found) => (
            <>
              <NetworkNotices {...found} />
              {error && <Notice kind="error" title={error.message} />}
              {found.devices.length === 0 ? (
                <EmptyState title="No devices found">
                  Turn on SSH on the machine, and connect it to Tailscale or to the hub's network.
                </EmptyState>
              ) : (
                <DeviceList
                  label="Devices on your networks"
                  devices={found.devices}
                  action={(device) =>
                    !workspace.archived && (
                      <Button
                        icon={Plus}
                        aria-label={`Add ${device.name}`}
                        disabled={!device.online}
                        onClick={() => setPicked(device)}
                      >
                        Add
                      </Button>
                    )
                  }
                />
              )}
            </>
          )}
        </Loaded>
      </Panel>
      {!workspace.archived && (
        <AddressPanel onChoose={(name) => setPicked({ name, isHub: false })} />
      )}
      {chosen && query.data && (
        <AddDialog
          workspaceId={workspace.id}
          device={chosen}
          suggestedUser={query.data.suggestedUser}
          onClose={close}
        />
      )}
    </>
  );
}

function AddressPanel({ onChoose }: { onChoose: (device: string) => void }) {
  const { errors, onSubmit } = useForm(z.object({ device: deviceNameSchema }), ({ device }) =>
    onChoose(device),
  );
  return (
    <Panel title="Not in the list?">
      <p>
        Devices on the local network are listed while they are awake and SSH is turned on there. You
        can also enter one yourself.
      </p>
      <form className={layout.form} onSubmit={onSubmit} noValidate>
        <TextField
          label="Name or address"
          name="device"
          hint="Such as laptop.local or 192.168.1.20."
          error={errors.device}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <Button type="submit">Continue</Button>
      </form>
    </Panel>
  );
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
  device: Pick<Device, 'name' | 'isHub'>;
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
          <p>
            Run the setup command on {name} first. It lets the hub in, and prints the user name and
            the fingerprint that you need here.
          </p>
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
