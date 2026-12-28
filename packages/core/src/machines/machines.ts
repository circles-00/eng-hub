import type { Machine } from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { WorkspaceRepository } from '../ports/hub-repositories';
import type { Machines } from '../ports/machines';
import type { StoredMachine } from '../ports/records';
import type { WorkspaceContext, WorkspaceContexts } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { openWorkspace } from '../workspace/workspaces';
import { withoutCheckout } from './checkouts';
import { noSuchMachine, refusedByMachine } from './problems';

export interface MachineServices {
  machines: Machines;
  clock: Clock;
  /** Null while it isn't known. */
  isOnline: (device: string) => boolean | null;
  /** Identifies the rules and skills that this workspace uses now. */
  currentLibrary: (workspace: WorkspaceContext) => string;
}

/** What belongs to this workspace on a machine. Folders are relative to the home folder. */
export function placeOnMachine(
  { id }: Pick<WorkspaceContext, 'id'>,
  { ownClaude }: Pick<StoredMachine, 'ownClaude'>,
) {
  const folder = `.local/share/eng-system/${id}`;
  return {
    folder,
    /** Names the session that keeps this workspace's agents running. */
    session: `eng-${id}`,
    /** Null where Claude uses the settings and sign-in that the machine already has. */
    claudeFolder: ownClaude ? `${folder}/claude` : null,
  };
}

export function describeMachine(
  workspace: WorkspaceContext,
  { isOnline, currentLibrary }: Pick<MachineServices, 'isOnline' | 'currentLibrary'>,
  machine: StoredMachine,
): Machine {
  const { id, device, system, login, check, tools = null, library } = machine;
  const { folder, claudeFolder } = placeOnMachine(workspace, machine);
  return {
    id,
    device,
    system,
    login: login && { user: login.user, fingerprint: login.fingerprint },
    online: isOnline(device),
    folder: `~/${folder}`,
    claudeFolder: claudeFolder ? `~/${claudeFolder}` : '~/.claude',
    check,
    tools,
    library: library && {
      at: library.at,
      current: library.fingerprint === currentLibrary(workspace),
    },
  };
}

/**
 * Whether another workspace already uses the Claude sign-in of this user on this machine. Then
 * this one gets its own, so that the two never share settings or conversations.
 */
export function isClaudeTaken(
  { workspaces, contexts }: { workspaces: WorkspaceRepository; contexts: WorkspaceContexts },
  workspaceId: string,
  { device, login }: Pick<StoredMachine, 'device' | 'login'>,
): boolean {
  return workspaces.list().some(({ id }) => {
    if (id === workspaceId) return false;
    const opened = openWorkspace(contexts, id);
    // What a damaged one uses can't be read, so it may be this.
    if (!opened.ok) return true;
    return opened.value.machines
      .list()
      .some(
        (other) => other.device === device && other.login?.user === login?.user && !other.ownClaude,
      );
  });
}

export async function addMachine(
  workspace: WorkspaceContext,
  services: MachineServices & {
    isClaudeTaken: (
      workspaceId: string,
      machine: Pick<StoredMachine, 'device' | 'login'>,
    ) => boolean;
  },
  wanted: { device: string; login: { user: string; fingerprint: string } | null },
): Promise<Result<Machine>> {
  const { machines } = services;
  const { device: name } = wanted;
  const named = { device: name, login: null };
  const devices = await machines.directory.list();
  if (!devices.ok) return refusedByMachine(devices.problem, named);
  const device = devices.value.find((candidate) => candidate.name === name);
  if (!device) return refusedByMachine('unknown_device', named);
  if (device.isHub !== (wanted.login === null)) {
    return refused(
      'conflict',
      `${name} ${device.isHub ? 'runs the hub, so it needs no user name' : 'needs a user name'}. Choose it again.`,
    );
  }
  let login: StoredMachine['login'] = null;
  if (wanted.login) {
    const identity = await confirmIdentity(machines, name, wanted.login.fingerprint);
    if (!identity.ok) return identity;
    login = { user: wanted.login.user, ...identity.value };
  }
  if (workspace.machines.list().some((other) => other.device === name)) {
    return refused('conflict', `${name} is already in this workspace.`);
  }
  const machine: StoredMachine = {
    id: newId(),
    device: name,
    system: device.system,
    login,
    ownClaude: services.isClaudeTaken(workspace.id, { device: name, login }),
    check: null,
    library: null,
  };
  workspace.atomically(() => {
    workspace.machines.save(machine);
    workspace.audit.record('machine_added', login ? `${name} as ${login.user}` : name);
  });
  return done(describeMachine(workspace, services, machine));
}

/** Pins the key that a machine shows now, in place of the one it had. */
export async function trustMachine(
  workspace: WorkspaceContext,
  services: MachineServices,
  id: string,
  fingerprint: string,
): Promise<Result<Machine>> {
  const before = workspace.machines.find(id);
  if (!before?.login) return noSuchMachine();
  const identity = await confirmIdentity(services.machines, before.device, fingerprint);
  if (!identity.ok) return identity;
  const { user } = before.login;
  return changeMachine(workspace, services, id, 'machine_trusted', {
    login: { user, ...identity.value },
    check: null,
  });
}

export async function checkMachine(
  workspace: WorkspaceContext,
  services: MachineServices,
  id: string,
): Promise<Result<Machine>> {
  const machine = workspace.machines.find(id);
  if (!machine) return noSuchMachine();
  const { claudeFolder } = placeOnMachine(workspace, machine);
  const { system } = machine;
  const parts = await services.machines.survey.check(machine, { system, claudeFolder });
  const at = services.clock.now().toISOString();
  return changeMachine(workspace, services, id, 'machine_checked', { check: { at, parts } });
}

/** Files on the machine stay, and so does its permission for the hub's key. */
export function removeMachine(
  workspace: WorkspaceContext,
  { machines }: Pick<MachineServices, 'machines'>,
  id: string,
): Result<{ done: true }> {
  const machine = workspace.machines.find(id);
  if (!machine) return noSuchMachine();
  const running = workspace.agents
    .list()
    .filter(({ machineId, phase }) => machineId === id && phase !== 'stopped').length;
  if (running > 0) {
    return refused(
      'conflict',
      `${running === 1 ? 'An agent still runs' : `${running} agents still run`} on ${machine.device}. Stop or remove ${running === 1 ? 'it' : 'them'} first.`,
    );
  }
  workspace.atomically(() => {
    workspace.machines.remove(id);
    for (const project of workspace.projects.list()) {
      if (id in project.checkouts) workspace.projects.save(withoutCheckout(project, id));
    }
    workspace.audit.record('machine_removed', machine.device);
  });
  machines.executor.disconnect(machine);
  return done({ done: true });
}

function changeMachine(
  workspace: WorkspaceContext,
  services: MachineServices,
  id: string,
  action: 'machine_trusted' | 'machine_checked',
  change: Partial<StoredMachine>,
): Result<Machine> {
  // It may have been removed while the hub waited for it.
  const now = workspace.machines.find(id);
  if (!now) return noSuchMachine();
  const after = { ...now, ...change };
  workspace.atomically(() => {
    workspace.machines.save(after);
    workspace.audit.record(action, now.device);
  });
  if (change.login) services.machines.executor.disconnect(now);
  return done(describeMachine(workspace, services, after));
}

/** Reads the identity again, so that what is pinned is what the user saw. */
async function confirmIdentity(
  { directory }: Machines,
  device: string,
  fingerprint: string,
): Promise<Result<{ hostKey: string; fingerprint: string }>> {
  const identity = await directory.readIdentity(device);
  if (!identity.ok) return refusedByMachine(identity.problem, { device, login: null });
  if (identity.value.fingerprint !== fingerprint) {
    return refused(
      'conflict',
      `${device} now shows another identity than the one you confirmed. Nothing was saved. Look at it again.`,
    );
  }
  return done(identity.value);
}
