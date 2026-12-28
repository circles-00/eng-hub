import { listMachinesRoute } from '@eng/contracts';
import { ButtonLink, EmptyState, List, ListRow, PageHeader, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import { OnlineMark, signInName, summarise } from './machine-words';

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
                Agents run on your own computers. Add one from your Tailscale network.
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
    </>
  );
}
