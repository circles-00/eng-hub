import type { Device, DeviceList as Devices } from '@eng/contracts';
import { List, ListRow, Notice, StatusMark } from '@eng/ui';
import type { ReactNode } from 'react';
import { systemName } from './machine-words';
import styles from './machines.module.css';

interface DeviceListProps {
  label: string;
  devices: readonly Device[];
  action: (device: Device) => ReactNode;
}

export function DeviceList({ label, devices, action }: DeviceListProps) {
  return (
    <List label={label}>
      {devices.map((device) => (
        <ListRow
          key={`${device.name} ${device.address}`}
          title={device.name}
          mark={
            device.online ? (
              <StatusMark kind="success">Online</StatusMark>
            ) : (
              <StatusMark kind="off">Offline</StatusMark>
            )
          }
          detail={describe(device)}
          action={!device.added && device.canRunAgents && action(device)}
          meta={device.added && addedAs(device.name, device.added)}
        />
      ))}
    </List>
  );
}

const addedAs = (name: string, added: string) => (name === added ? 'Added' : `Added as ${added}`);

const networkNames = { tailscale: 'Tailscale', local: 'the local network' };

function describe({ name, system, isHub, canRunAgents, networks, address }: Device): string {
  if (isHub) return `${systemName(system)}, runs the hub and needs no setup`;
  const where = `on ${networks.map((network) => networkNames[network]).join(' and ')}`;
  const facts = [
    system && systemName(system),
    where,
    address !== name && address,
    !canRunAgents && "can't run agents",
  ];
  const text = facts.filter(Boolean).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const tailscaleProblems = {
  not_installed: [
    'Tailscale is not installed where the hub runs',
    'With it, the hub also reaches your machines on other networks.',
  ],
  not_running: [
    'Tailscale is not running where the hub runs',
    'Start it to see your devices on other networks too.',
  ],
  signed_out: [
    'Tailscale is signed out where the hub runs',
    'Sign in to see your devices on other networks too.',
  ],
} as const;

/** Which networks the list leaves out, and why. */
export function NetworkNotices({ tailscale, localNetwork }: Devices) {
  const [title, advice] = tailscale === 'ready' ? [] : tailscaleProblems[tailscale];
  return (
    <div className={styles.notices}>
      {title && (
        <Notice kind="warning" title={title}>
          {advice}
        </Notice>
      )}
      {localNetwork === 'none' && (
        <Notice kind="info" title="The hub's computer is not on a local network">
          Connect it to the same network as the machine, or use Tailscale.
        </Notice>
      )}
      {localNetwork === 'off' && (
        <Notice kind="info" title="Looking on the local network is turned off">
          The setting HUB_LOCAL_NETWORK turns it on. Until then, enter the address of a device.
        </Notice>
      )}
    </div>
  );
}
