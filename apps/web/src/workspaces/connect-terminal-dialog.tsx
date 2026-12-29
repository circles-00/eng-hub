import { type AgentTool, addMcpConnectionRoute, agentTools, type Workspace } from '@eng/contracts';
import { Button, Command, ConfirmDialog, Dialog, Notice, Tabs, TextField } from '@eng/ui';
import { X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import styles from './connect-terminal-dialog.module.css';

const formId = 'connect-terminal';

/** Makes a token, and shows it this once inside of the commands that need it. */
export function ConnectTerminalDialog({
  workspace,
  address,
  isLocal,
  onClose,
}: {
  workspace: Workspace;
  address: string;
  /** The address works on the hub's own computer only. */
  isLocal: boolean;
  onClose: () => void;
}) {
  const { id, name } = workspace;
  const add = useHubMutation(addMcpConnectionRoute);
  const [leaving, setLeaving] = useState(false);
  const { errors, onSubmit } = useForm(addMcpConnectionRoute.body, (body) =>
    add.mutate({ params: { workspaceId: id }, body }),
  );

  if (add.data) {
    const { connection, token } = add.data;
    return (
      <Dialog
        title={`Connect ${connection.name}`}
        open
        onOpenChange={() => setLeaving(true)}
        actions={
          <Button variant="main" onClick={onClose}>
            Done
          </Button>
        }
      >
        <TerminalCommands workspace={workspace} address={address} token={token} />
        {isLocal && (
          <p className={layout.muted}>This address works on the hub&apos;s own computer only.</p>
        )}
        <ConfirmDialog
          title="Close without the token?"
          open={leaving}
          onOpenChange={setLeaving}
          confirm={{ label: 'Close without it', icon: X, danger: true }}
          onConfirm={onClose}
        >
          <p>
            It can&apos;t be shown again. If you didn&apos;t run the command yet, you have to revoke{' '}
            {connection.name} and connect it anew.
          </p>
        </ConfirmDialog>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Connect a terminal"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={add.isPending}>
            Make a token
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <p>
          It can use {name} and no other workspace. You can revoke it here at any time, and the
          audit log has everything it does.
        </p>
        <TextField
          label="Name"
          name="name"
          hint="Such as Laptop, or Codex at work."
          error={errors.name}
          autoComplete="off"
          data-focus-first
        />
        {add.error && <Notice kind="error" title={add.error.message} />}
      </form>
    </Dialog>
  );
}

function TerminalCommands({
  workspace: { id, name },
  address,
  token,
}: {
  workspace: Workspace;
  address: string;
  token: string;
}) {
  const [tool, setTool] = useState<AgentTool>('claude');
  const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  // More than one workspace can be connected in the same terminal, and names can come out the same.
  const server = `${['eng', ...words].join('-').slice(0, 32).replace(/-$/, '')}-${id.slice(0, 4)}`;
  const variable = `${server.replaceAll('-', '_').toUpperCase()}_TOKEN`;
  const header = `--header "Authorization: Bearer ${token}"`;
  const commands: Record<AgentTool, { command: string; note?: ReactNode }> = {
    claude: {
      command: `claude mcp add --scope user --transport http ${server} ${address} ${header}`,
    },
    codex: {
      command: `export ${variable}=${token}\ncodex mcp add ${server} --url ${address} --bearer-token-env-var ${variable}`,
      note: (
        <p>
          Codex looks for the token in that variable each time it starts. Put the first line in the
          startup file of your shell too, such as <code>~/.zshrc</code>.
        </p>
      ),
    },
    agy: { command: `agy mcp add ${header} ${server} ${address}` },
  };

  return (
    <div className={styles.commands}>
      <Notice kind="warning" title="The token is shown only now">
        Run the command before you close this. It has the token in it, so your shell&apos;s history
        will too.
      </Notice>
      <Tabs
        label="Tool"
        value={tool}
        onChange={setTool}
        tabs={(['claude', 'codex', 'agy'] as const).map((value) => ({
          value,
          label: agentTools[value].name,
          content: (
            <div className={styles.tool}>
              <Command label={`command for ${agentTools[value].name}`}>
                {commands[value].command}
              </Command>
              {commands[value].note}
            </div>
          ),
        }))}
      />
    </div>
  );
}
