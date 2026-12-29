import { listMachinesRoute, type Machine } from '@eng/contracts';
import { Button, EmptyState, Notice, PageHeader, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import layout from '../agents/agent-page.module.css';
import { usePhone } from '../agents/use-phone';
import { useRoomAboveKeyboard } from '../agents/use-room-above-keyboard';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useMedia } from '../shared/use-media';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { TerminalBoard, TerminalControls } from './terminal-board';
import { useBoard } from './use-board';

/** All terminals of the workspace on a machine, also those beside an agent that is gone. */
export function TerminalsPage() {
  const { machineId } = useParams({ from: '/w/$workspaceId/data/machines/$machineId/terminals' });
  const { id: workspaceId } = useWorkspacePage('Terminals');
  const query = useQuery(hubQuery(listMachinesRoute, { params: { workspaceId } }));
  const machine = query.data?.machines.find(({ id }) => id === machineId);
  const room = useRoomAboveKeyboard();

  return (
    <div className={layout.page} data-keyboard={room && true} style={room}>
      <div className={layout.top}>
        <PageHeader
          title="Terminals"
          detail={machine?.device}
          back={{
            label: 'Back to the machine',
            link: (
              <Link to="/w/$workspaceId/machines/$machineId" params={{ workspaceId, machineId }} />
            ),
          }}
        />
      </div>
      {machine ? (
        <MachineTerminals machine={machine} />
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
    </div>
  );
}

function MachineTerminals({ machine: { id: machineId, device } }: { machine: Machine }) {
  const { id: workspaceId, archived } = useWorkspace();
  const isPhone = usePhone();
  const isTouch = useMedia('(pointer: coarse)');
  const board = useBoard({
    ...{ workspaceId, machineId, device, isTouch },
    canType: !archived,
    isOn: true,
  });
  const { query, shown, isBusy, open, problem } = board;

  return (
    <div className={layout.panes}>
      <div className={layout.main}>
        {shown ? (
          <TerminalBoard board={board} isPhone={isPhone} />
        ) : (
          <Loaded query={query} label="Loading the terminals">
            {() => (
              <div className={layout.instead}>
                {problem && <Notice kind="error" title={problem} />}
                <EmptyState
                  title={`No terminals are open on ${device}`}
                  action={
                    !archived && (
                      <Button
                        variant="main"
                        icon={Plus}
                        pending={isBusy}
                        onClick={() => open('space')}
                      >
                        Open a shell
                      </Button>
                    )
                  }
                >
                  Agents that the hub starts show here too.
                </EmptyState>
              </div>
            )}
          </Loaded>
        )}
        {shown && (
          <div className={layout.controls}>
            {query.error && <Notice kind="info" title={query.error.message} />}
            <TerminalControls board={board} isPhone={isPhone} />
          </div>
        )}
      </div>
    </div>
  );
}
