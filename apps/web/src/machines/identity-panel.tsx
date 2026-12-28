import { type Machine, readIdentityRoute, trustMachineRoute } from '@eng/contracts';
import { Button, ConfirmDialog, Notice, Panel } from '@eng/ui';
import { ShieldCheck } from 'lucide-react';
import { useHubMutation, useHubRequest } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspace } from '../shell/workspace';
import styles from './machines.module.css';

interface IdentityPanelProps {
  machine: Machine;
  login: NonNullable<Machine['login']>;
}

/** What the hub knows this machine by, and accepting another one after a new installation. */
export function IdentityPanel({ machine: { id, device }, login }: IdentityPanelProps) {
  const { id: workspaceId, archived } = useWorkspace();
  const params = { workspaceId };
  const identity = useHubRequest(readIdentityRoute);
  const trust = useHubMutation(trustMachineRoute, () => identity.reset());
  const shown = identity.data?.fingerprint;
  const isChanged = shown !== undefined && shown !== login.fingerprint;

  return (
    <Panel title="Identity">
      <p>The hub connects only while {device} shows this fingerprint.</p>
      <p className={styles.fingerprint}>
        <code>{login.fingerprint}</code>
      </p>
      {identity.error && <Notice kind="error" title={identity.error.message} />}
      {shown && !isChanged && <Notice kind="info" title={`${device} shows the same one now`} />}
      {!archived && (
        <div className={layout.actions}>
          <Button
            icon={ShieldCheck}
            pending={identity.isPending}
            onClick={() => {
              trust.reset();
              identity.mutate({ params, query: { device } });
            }}
          >
            Compare with the machine
          </Button>
        </div>
      )}
      <ConfirmDialog
        title={`${device} shows another identity`}
        open={isChanged}
        onOpenChange={() => identity.reset()}
        confirm={{ label: 'Trust the new one', icon: ShieldCheck, danger: true }}
        pending={trust.isPending}
        problem={trust.error?.message}
        onConfirm={() => {
          if (shown) {
            trust.mutate({ params: { ...params, machineId: id }, body: { fingerprint: shown } });
          }
        }}
      >
        <p>
          That is expected after a new installation. Otherwise another machine may be posing as it,
          and would get everything the hub sends there.
        </p>
        <p className={styles.fingerprint}>
          <code>{shown}</code>
        </p>
        <p>
          Trust it only if the setup command prints this fingerprint on {device}. Run it there
          again: after a new installation, the hub's key is gone too.
        </p>
      </ConfirmDialog>
    </Panel>
  );
}
