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
  type MachineServices,
  refusedByMachine,
  removeMachine,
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
  return [
    workspaceRoute(listDevicesRoute, async () => {
      const devices = await machines.directory.list();
      if (!devices.ok) return refusedByMachine(devices.problem, { device: '', login: null });
      return done({ devices: devices.value, suggestedUser: hubUser });
    }),
    workspaceRoute(readIdentityRoute, async (_, { query: { device } }) => {
      const identity = await machines.directory.readIdentity(device);
      return identity.ok
        ? done(identity.value)
        : refusedByMachine(identity.problem, { device, login: null });
    }),
    workspaceRoute(machineSetupRoute, () => done({ script: machines.setupScript })),
    workspaceRoute(listMachinesRoute, (workspace) =>
      done({
        machines: workspace.machines
          .list()
          .map((machine) => describeMachine(workspace, options, machine)),
      }),
    ),
    workspaceRoute(addMachineRoute, (workspace, { body }) =>
      addMachine(
        workspace,
        { ...options, isClaudeTaken: (id, machine) => isClaudeTaken(options, id, machine) },
        body,
      ),
    ),
    workspaceRoute(trustMachineRoute, (workspace, { params, body }) =>
      trustMachine(workspace, options, params.machineId, body.fingerprint),
    ),
    workspaceRoute(checkMachineRoute, (workspace, { params }) =>
      checkMachine(workspace, options, params.machineId),
    ),
    workspaceRoute(removeMachineRoute, (workspace, { params }) =>
      removeMachine(workspace, options, params.machineId),
    ),
  ];
}
