import {
  addMachineRoute,
  checkMachineRoute,
  listDevicesRoute,
  listMachinesRoute,
  machineSetupRoute,
  readIdentityRoute,
  removeMachineRoute,
  trustMachineRoute,
} from '@eng/contracts';
import {
  addMachine,
  checkMachine,
  describeMachine,
  done,
  isClaudeTaken,
  listDevices,
  type MachineServices,
  refusedByMachine,
  removeMachine,
  type StoredMachine,
  trustMachine,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

interface Options extends MachineServices {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  /** Who the hub runs as. */
  hubUser: string;
}

export function machineRoutes(options: Options) {
  const { machines, hubUser } = options;
  const placing = {
    ...options,
    isClaudeTaken: (id: string, machine: Pick<StoredMachine, 'device' | 'login'>) =>
      isClaudeTaken(options, id, machine),
  };
  return [
    workspaceRoute(listDevicesRoute, async (workspace, { query: { search } }) =>
      done({
        ...(await listDevices(workspace, machines, search === 'yes')),
        suggestedUser: hubUser,
      }),
    ),
    workspaceRoute(readIdentityRoute, async (workspace, { query: { device } }) => {
      const saved = workspace.machines.list().find((machine) => machine.device === device);
      const machine = saved ?? { device, login: null };
      const identity = await machines.directory.readIdentity(machine);
      return identity.ok
        ? done({ fingerprint: identity.value.fingerprint })
        : refusedByMachine(identity.problem, machine);
    }),
    workspaceRoute(machineSetupRoute, () => done({ script: machines.setupScript })),
    workspaceRoute(listMachinesRoute, (workspace) =>
      done({
        machines: workspace.machines
          .list()
          .map((machine) => describeMachine(workspace, options, machine)),
      }),
    ),
    workspaceRoute(addMachineRoute, (workspace, { body }) => addMachine(workspace, placing, body)),
    workspaceRoute(trustMachineRoute, (workspace, { params, body }) =>
      trustMachine(workspace, placing, params.machineId, body.fingerprint),
    ),
    workspaceRoute(checkMachineRoute, (workspace, { params }) =>
      checkMachine(workspace, options, params.machineId),
    ),
    workspaceRoute(removeMachineRoute, (workspace, { params }) =>
      removeMachine(workspace, options, params.machineId),
    ),
  ];
}
