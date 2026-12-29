import type { DeviceList, Machine } from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { WorkspaceRepository } from '../ports/hub-repositories';
import type { MachineDirectory, Machines } from '../ports/machines';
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
  isOnline: (machine: Pick<StoredMachine, 'device' | 'login'>) => boolean | null;
  /** Identifies the rules and skills that a project uses now, or without one the workspace. */
  currentLibrary: (workspace: WorkspaceContext, projectId: string | null) => string;
}

/** For all that the hub keeps for a workspace on a machine, from the home folder. */
export const folderOnMachine = ({ id }: Pick<WorkspaceContext, 'id'>) =>
  `.local/share/eng-system/${id}`;

/** What belongs to this workspace on a machine. Folders are relative to the home folder. */
export function placeOnMachine(
  { id }: Pick<WorkspaceContext, 'id'>,
  { ownClaude }: Pick<StoredMachine, 'ownClaude'>,
) {
  const folder = folderOnMachine({ id });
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
  const { id, device, system, login, check, tools = null } = machine;
  const { folder, claudeFolder } = placeOnMachine(workspace, machine);
  return {
    id,
    device,
    system,
    login: login && { user: login.user, fingerprint: login.fingerprint },
    online: isOnline(machine),
    folder: `~/${folder}`,
    claudeFolder: claudeFolder ? `~/${claudeFolder}` : '~/.claude',
    check,
    tools,
    library: describeCopies(workspace, currentLibrary, machine),
  };
}

/**
 * A machine is behind when any copy there is that something uses. Work in a project reads the copy
 * of that project, so the workspace's own only counts while there is no other, or for an agent
 * without a project.
 */
function describeCopies(
  workspace: WorkspaceContext,
  currentLibrary: MachineServices['currentLibrary'],
  { id, library, projectLibraries = {} }: StoredMachine,
): Machine['library'] {
  const ofProjects = Object.entries(projectLibraries).map(([projectId, sent]) => ({
    ...sent,
    projectId,
  }));
  const usesOwn =
    ofProjects.length === 0 ||
    workspace.agents.list().some((agent) => agent.machineId === id && !agent.projectId);
  const copies = [...(library && usesOwn ? [{ ...library, projectId: null }] : []), ...ofProjects];
  const at = copies
    .map((copy) => copy.at)
    .sort()
    .at(-1);
  if (at === undefined) return null;
  const isCurrent = ({ projectId, fingerprint }: (typeof copies)[number]) =>
    fingerprint === currentLibrary(workspace, projectId);
  return { at, current: copies.every(isCurrent) };
}

/** Whether both are the same device and the same user on it, however the hub reaches them. */
export function isSameAccount(
  one: Pick<StoredMachine, 'device' | 'login'>,
  other: Pick<StoredMachine, 'device' | 'login'>,
): boolean {
  if (one.login?.user !== other.login?.user) return false;
  return one.device === other.device || isKnownAs(one, other.login?.hostKey);
}

const isKnownAs = ({ login }: Pick<StoredMachine, 'login'>, hostKey: string | null | undefined) =>
  typeof hostKey === 'string' && login?.hostKey === hostKey;

/** The devices on the hub's networks, and which of them this workspace has. */
export async function listDevices(
  { machines }: WorkspaceContext,
  { directory }: Machines,
  search: boolean,
): Promise<Omit<DeviceList, 'suggestedUser'>> {
  const saved = machines.list();
  const found = await directory.list({ search, saved });
  const devices = found.devices.map(({ hostKey, ...device }) => ({
    ...device,
    added:
      saved.find((machine) =>
        device.isHub
          ? !machine.login
          : machine.device === device.name || isKnownAs(machine, hostKey),
      )?.device ?? null,
  }));
  return { ...found, devices };
}

/**
 * Whether another workspace already uses the Claude sign-in of this user on this machine. Then
 * this one gets its own, so that the two never share settings or conversations.
 */
export function isClaudeTaken(
  { workspaces, contexts }: { workspaces: WorkspaceRepository; contexts: WorkspaceContexts },
  workspaceId: string,
  machine: Pick<StoredMachine, 'device' | 'login'>,
): boolean {
  return workspaces.list().some(({ id }) => {
    if (id === workspaceId) return false;
    const opened = openWorkspace(contexts, id);
    // What a damaged one uses can't be read, so it may be this.
    if (!opened.ok) return true;
    return opened.value.machines
      .list()
      .some((other) => isSameAccount(other, machine) && !other.ownClaude);
  });
}

interface PlacingServices extends MachineServices {
  isClaudeTaken: (workspaceId: string, machine: Pick<StoredMachine, 'device' | 'login'>) => boolean;
}

export async function addMachine(
  workspace: WorkspaceContext,
  services: PlacingServices,
  wanted: { device: string; login: { user: string; fingerprint: string } | null },
): Promise<Result<Machine>> {
  const { directory } = services.machines;
  const { devices } = await directory.list();
  let device = devices.find(({ isHub, name }) => isHub && name === wanted.device);
  if (Boolean(device) !== (wanted.login === null)) {
    return refused(
      'conflict',
      `${wanted.device} ${device ? 'runs the hub, so it needs no user name' : 'needs a user name'}. Choose it again.`,
    );
  }
  let login: StoredMachine['login'] = null;
  if (wanted.login) {
    const identity = await confirmIdentity(
      directory,
      { device: wanted.device, login: null },
      wanted.login.fingerprint,
    );
    if (!identity.ok) return identity;
    const { hostKey, fingerprint } = identity.value;
    device = identity.value.device;
    login = { user: wanted.login.user, hostKey, fingerprint };
  }
  if (!device) return noSuchMachine();
  const { name, system } = device;
  const same = workspace.machines
    .list()
    .find((other) =>
      login ? other.device === name || isKnownAs(other, login.hostKey) : !other.login,
    );
  if (same) {
    const known = same.device === name ? '' : ` as ${same.device}`;
    return refused('conflict', `${name} is already in this workspace${known}.`);
  }
  const machine: StoredMachine = {
    id: newId(),
    device: name,
    system,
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

/**
 * Pins the key that a machine shows now, in place of the one it had. Another workspace may have
 * added the same device meanwhile, so whose Claude settings it uses is decided again.
 */
export async function trustMachine(
  workspace: WorkspaceContext,
  services: PlacingServices,
  id: string,
  fingerprint: string,
): Promise<Result<Machine>> {
  const before = workspace.machines.find(id);
  if (!before?.login) return noSuchMachine();
  const identity = await confirmIdentity(services.machines.directory, before, fingerprint);
  if (!identity.ok) return identity;
  // Nothing waits from here on, so that two at once can't both get the same settings.
  const now = workspace.machines.find(id);
  if (!now) return noSuchMachine();
  const { device } = now;
  const { hostKey } = identity.value;
  const twin = workspace.machines
    .list()
    .find((other) => other.id !== id && isKnownAs(other, hostKey));
  if (twin) {
    return refused(
      'conflict',
      `${device} is the same device as ${twin.device}, which is in this workspace too. Remove one of them.`,
    );
  }
  const login = { user: before.login.user, hostKey, fingerprint };
  const mustMove = !now.ownClaude && services.isClaudeTaken(workspace.id, { device, login });
  const running = mustMove ? countRunning(workspace, id) : 0;
  if (running > 0) {
    return refused(
      'conflict',
      `Another workspace now uses the Claude settings in ~/.claude on ${device}, so this one needs its own there. ${running === 1 ? 'An agent is' : `${running} agents are`} still listed as running with the old ones. Remove ${running === 1 ? 'it' : 'them'} under Agents, then confirm the identity again.`,
    );
  }
  return changeMachine(
    workspace,
    services,
    id,
    'machine_trusted',
    { login, ownClaude: now.ownClaude || mustMove, check: null },
    mustMove ? `${device}, now with its own Claude settings` : device,
  );
}

export async function checkMachine(
  workspace: WorkspaceContext,
  services: MachineServices,
  id: string,
): Promise<Result<Machine>> {
  const machine = workspace.machines.find(id);
  if (!machine) return noSuchMachine();
  const { claudeFolder } = placeOnMachine(workspace, machine);
  const { directory, survey } = services.machines;
  directory.tryAgain(machine);
  // The router may have given it another address.
  if (machine.login && !(await directory.answers(machine))) await directory.list({ search: true });
  const { system, parts } = await survey.check(machine, { system: machine.system, claudeFolder });
  const at = services.clock.now().toISOString();
  return changeMachine(workspace, services, id, 'machine_checked', {
    system: system ?? machine.system,
    check: { at, parts },
  });
}

/** Files on the machine stay, and so does its permission for the hub's key. */
export function removeMachine(
  workspace: WorkspaceContext,
  { machines }: Pick<MachineServices, 'machines'>,
  id: string,
): Result<{ done: true }> {
  const machine = workspace.machines.find(id);
  if (!machine) return noSuchMachine();
  const running = countRunning(workspace, id);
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

const countRunning = ({ agents }: WorkspaceContext, id: string) =>
  agents.list().filter(({ machineId, phase }) => machineId === id && phase !== 'stopped').length;

function changeMachine(
  workspace: WorkspaceContext,
  services: MachineServices,
  id: string,
  action: 'machine_trusted' | 'machine_checked',
  change: Partial<StoredMachine>,
  subject?: string,
): Result<Machine> {
  // It may have been removed while the hub waited for it.
  const now = workspace.machines.find(id);
  if (!now) return noSuchMachine();
  const after = { ...now, ...change };
  workspace.atomically(() => {
    workspace.machines.save(after);
    workspace.audit.record(action, subject ?? now.device);
  });
  if (change.login) services.machines.executor.disconnect(now);
  return done(describeMachine(workspace, services, after));
}

/** Reads the identity again, so that what is pinned is what the user saw. */
async function confirmIdentity(
  directory: MachineDirectory,
  machine: Pick<StoredMachine, 'device' | 'login'>,
  fingerprint: string,
) {
  const identity = await directory.readIdentity(machine);
  if (!identity.ok) return refusedByMachine(identity.problem, machine);
  if (identity.value.fingerprint !== fingerprint) {
    return refused(
      'conflict',
      `${machine.device} now shows another identity than the one you confirmed. Nothing was saved. Look at it again.`,
    );
  }
  return done(identity.value);
}
