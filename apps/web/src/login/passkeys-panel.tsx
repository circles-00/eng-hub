import { listPasskeysRoute, type PasskeySummary, removePasskeyRoute } from '@eng/contracts';
import { Button, ConfirmDialog, EmptyState, List, ListRow, Notice, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo, formatDay } from '../shared/format-time';
import styles from './passkeys-panel.module.css';
import { useAddPasskey } from './use-passkeys';

export function PasskeysPanel() {
  const query = useQuery(hubQuery(listPasskeysRoute, {}));
  const add = useAddPasskey();
  const [chosen, setChosen] = useState<PasskeySummary>();
  const remove = useHubMutation(removePasskeyRoute, () => setChosen(undefined));

  return (
    <Panel
      title="Passkeys"
      flush
      action={
        <Button icon={Plus} pending={add.isPending} onClick={() => add.mutate()}>
          Add passkey
        </Button>
      }
    >
      {add.error && (
        <div className={styles.problem}>
          <Notice kind="error" title={add.error.message} />
        </div>
      )}
      <Loaded query={query} label="Loading passkeys">
        {({ passkeys }) =>
          passkeys.length === 0 ? (
            <EmptyState title="No passkeys yet">
              A passkey signs you in with your fingerprint, face or device PIN instead of the
              password.
            </EmptyState>
          ) : (
            <List label="Passkeys">
              {passkeys.map((passkey) => (
                <ListRow
                  key={passkey.id}
                  title={passkey.name}
                  detail={`For ${passkey.host}, added ${formatDay(passkey.createdAt)}`}
                  meta={passkey.lastUsedAt ? `Used ${formatAgo(passkey.lastUsedAt)}` : 'Never used'}
                  action={
                    <Button
                      variant="danger"
                      icon={Trash2}
                      aria-label={`Remove passkey ${passkey.name}`}
                      onClick={() => {
                        remove.reset();
                        setChosen(passkey);
                      }}
                    >
                      Remove
                    </Button>
                  }
                />
              ))}
            </List>
          )
        }
      </Loaded>
      <ConfirmDialog
        title="Remove this passkey?"
        open={chosen !== undefined}
        onOpenChange={() => setChosen(undefined)}
        confirm={{ label: 'Remove passkey', icon: Trash2, danger: true }}
        pending={remove.isPending}
        problem={remove.error?.message}
        onConfirm={() => chosen && remove.mutate({ params: { passkeyId: chosen.id } })}
      >
        {chosen && (
          <p>
            The passkey made with {chosen.name} on {formatDay(chosen.createdAt)} stops working on{' '}
            {chosen.host}. You can still sign in with your password, and add a new passkey later.
          </p>
        )}
      </ConfirmDialog>
    </Panel>
  );
}
