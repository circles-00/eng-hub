import { listSessionsRoute, revokeSessionRoute, type Session } from '@eng/contracts';
import { Badge, Button, ConfirmDialog, List, ListRow, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo, formatDayAndTime } from '../shared/format-time';

export function SessionsPanel() {
  const query = useQuery(hubQuery(listSessionsRoute, {}));
  const [chosen, setChosen] = useState<Session>();
  const revoke = useHubMutation(revokeSessionRoute, () => setChosen(undefined));

  return (
    <Panel title="Signed-in devices" flush>
      <Loaded query={query} label="Loading devices">
        {({ sessions }) => (
          <List label="Signed-in devices">
            {sessions.map((session) => (
              <ListRow
                key={session.id}
                title={session.device}
                detail={`Signed in ${formatDayAndTime(session.signedInAt)}`}
                meta={session.current ? undefined : `Seen ${formatAgo(session.lastSeenAt)}`}
                action={
                  session.current ? (
                    <Badge>This device</Badge>
                  ) : (
                    <Button
                      variant="danger"
                      icon={LogOut}
                      aria-label={`Sign out ${session.device}`}
                      onClick={() => {
                        revoke.reset();
                        setChosen(session);
                      }}
                    >
                      Sign out
                    </Button>
                  )
                }
              />
            ))}
          </List>
        )}
      </Loaded>
      <ConfirmDialog
        title="Sign this device out?"
        open={chosen !== undefined}
        onOpenChange={() => setChosen(undefined)}
        confirm={{ label: 'Sign device out', icon: LogOut, danger: true }}
        pending={revoke.isPending}
        problem={revoke.error?.message}
        onConfirm={() => chosen && revoke.mutate({ params: { sessionId: chosen.id } })}
      >
        {chosen && (
          <p>
            {chosen.device}, signed in {formatDayAndTime(chosen.signedInAt)}, has to sign in again
            to open the hub.
          </p>
        )}
      </ConfirmDialog>
    </Panel>
  );
}
