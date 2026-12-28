import { listMachinesRoute } from '@eng/contracts';
import { Button, ButtonLink, EmptyState, List, ListRow, Notice, PageHeader, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus, RefreshCw } from 'lucide-react';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import { DeviceList, NetworkNotices } from './device-list';
import { OnlineMark, signInName, summarise } from './machine-words';
import { useDevices } from './use-devices';

export function MachinesPage() {
  const workspace = useWorkspacePage('Machines');
  const params = { workspaceId: workspace.id };
  const query = useQuery(hubQuery(listMachinesRoute, { params }));

  const addButton = !workspace.archived && (
    <ButtonLink
      variant="main"
      icon={Plus}
      link={<Link to="/w/$workspaceId/machines/add" params={params} />}
    >
      Add machine
    </ButtonLink>
  );

  return (
    <>
      <PageHeader title="Machines">
        {query.data && query.data.machines.length > 0 && addButton}
      </PageHeader>
      <Panel flush>
        <Loaded query={query} label="Loading machines">
          {({ machines }) =>
            machines.length === 0 ? (
              <EmptyState title="No machines yet" action={addButton}>
                Agents run on your own computers, on Tailscale or on the local network.
              </EmptyState>
            ) : (
              <List label="Machines">
                {machines.map((machine) => (
                  <ListRow
                    key={machine.id}
                    title={machine.device}
                    opener={
                      <Link
                        to="/w/$workspaceId/machines/$machineId"
                        params={{ ...params, machineId: machine.id }}
                      />
                    }
                    mark={<OnlineMark online={machine.online} />}
                    detail={signInName(machine)}
                    meta={summarise(machine.check)}
                  />
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>
      {!workspace.archived && <FoundPanel workspaceId={workspace.id} />}
    </>
  );
}

/** Devices that could be added. The local network is looked at only when the user asks. */
function FoundPanel({ workspaceId }: { workspaceId: string }) {
  const { query, error, isLooking, lookAgain } = useDevices(workspaceId, false);
  return (
    <Panel
      title="Found, not added yet"
      flush
      action={
        <Button icon={RefreshCw} pending={isLooking} onClick={lookAgain}>
          {isLooking ? 'Looking' : 'Look on the local network'}
        </Button>
      }
    >
      <Loaded query={query} label="Loading your devices">
        {(found) => {
          const others = found.devices.filter(
            ({ added, canRunAgents }) => added === null && canRunAgents,
          );
          return (
            <>
              <NetworkNotices {...found} />
              {error && <Notice kind="error" title={error.message} />}
              {others.length === 0 ? (
                <EmptyState title="No other devices">
                  {found.localNetwork === 'not_searched'
                    ? 'The hub has not looked on the local network yet.'
                    : 'A device on the local network shows while SSH is turned on there.'}
                </EmptyState>
              ) : (
                <DeviceList
                  label="Devices that are not added yet"
                  devices={others}
                  action={({ name, online }) =>
                    online && (
                      <ButtonLink
                        icon={Plus}
                        link={
                          <Link
                            to="/w/$workspaceId/machines/add"
                            params={{ workspaceId }}
                            search={{ device: name }}
                            aria-label={`Add ${name}`}
                          />
                        }
                      >
                        Add
                      </ButtonLink>
                    )
                  }
                />
              )}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}
