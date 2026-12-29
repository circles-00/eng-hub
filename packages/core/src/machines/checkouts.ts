import type { Project, RepositoryOnMachine } from '@eng/contracts';
import type { FoundRepository, MachineSurvey } from '../ports/machines';
import type { StoredConnection, WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { noSuchMachine, refusedByMachine } from './problems';

/** The repositories under a folder, each with the project it is, or the connection it could use. */
export async function findRepositories(
  { machines, projects, connections, audit }: WorkspaceContext,
  survey: MachineSurvey,
  machineId: string,
  folder: string,
): Promise<Result<{ repositories: RepositoryOnMachine[] }>> {
  const machine = machines.find(machineId);
  if (!machine) return noSuchMachine();
  const found = await survey.repositories(machine, folder);
  audit.record('machine_searched', `${machine.device}: ${folder}`);
  if (!found.ok) return refusedByMachine(found.problem, machine);
  const forges = connections.list().filter(({ service }) => service !== 'jira');
  const repositories = found.value.map(({ path, remote }): RepositoryOnMachine => {
    const origin = remote === null ? undefined : readRemote(remote);
    const usable = forges.filter((connection) => origin?.host === hostOf(connection));
    const project = projects
      .list()
      .find(
        ({ connectionId, repository }) =>
          usable.some(({ id }) => id === connectionId) && isSame(repository, origin?.repository),
      );
    return {
      path: normalizeCheckoutPath(path),
      origin: origin ?? null,
      projectId: project?.id ?? null,
      connectionId: usable[0]?.id ?? null,
    };
  });
  return done({ repositories });
}

/** Remembers where a project is on a machine, once the machine confirmed that it is there. */
export async function setCheckout(
  workspace: WorkspaceContext,
  survey: MachineSurvey,
  { projectId, machineId }: { projectId: string; machineId: string },
  folder: string,
): Promise<Result<Project>> {
  const machine = workspace.machines.find(machineId);
  if (!machine) return noSuchMachine();
  if (!workspace.projects.find(projectId)) return noSuchProject();
  const found = await survey.repositories(machine, folder);
  if (!found.ok) return refusedByMachine(found.problem, machine);
  const checkout = found.value.find(({ path }) => isPlace(path, folder));
  if (!checkout) {
    return refused('invalid', `No Git repository is at ${folder} on ${machine.device}.`);
  }

  // Both may have been removed while the hub waited for the machine.
  const project = workspace.projects.find(projectId);
  if (!project) return noSuchProject();
  if (!workspace.machines.find(machineId)) return noSuchMachine();
  if (!isRepository(checkout, project)) {
    return refused('conflict', `${folder} on ${machine.device} is not ${project.repository}.`);
  }
  const path = normalizeCheckoutPath(checkout.path);
  const after = { ...project, checkouts: { ...project.checkouts, [machineId]: path } };
  workspace.atomically(() => {
    workspace.projects.save(after);
    workspace.audit.record('checkout_set', `${project.repository} on ${machine.device}: ${path}`);
  });
  return done(after);
}

/** The folder itself stays as it is. */
export function removeCheckout(
  { projects, machines, audit, atomically }: WorkspaceContext,
  { projectId, machineId }: { projectId: string; machineId: string },
): Result<Project> {
  const machine = machines.find(machineId);
  if (!machine) return noSuchMachine();
  const project = projects.find(projectId);
  if (!project) return noSuchProject();
  const after = withoutCheckout(project, machineId);
  atomically(() => {
    projects.save(after);
    audit.record('checkout_removed', `${project.repository} on ${machine.device}`);
  });
  return done(after);
}

export function withoutCheckout(project: Project, machineId: string): Project {
  const { [machineId]: _, ...checkouts } = project.checkouts;
  return { ...project, checkouts };
}

/**
 * The host and repository in the address of a Git remote, such as `git@github.com:acme/web.git`.
 * Nothing else of it may reach the browser, as it can hold a password.
 */
export function readRemote(remote: string): { host: string; repository: string } | undefined {
  const short = /^(?:[^@/:]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(remote);
  const address = short ? `ssh://${short[1]}/${short[2]}` : remote;
  if (!URL.canParse(address)) return undefined;
  const { protocol, hostname, pathname } = new URL(address);
  if (!['https:', 'http:', 'ssh:', 'git:'].includes(protocol)) return undefined;
  const repository = decode(pathname)
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/, '');
  return hostname && repository ? { host: hostname.toLowerCase(), repository } : undefined;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Without a remote that can be read, only the user knows. */
function isRepository({ remote }: FoundRepository, { repository, url }: Project): boolean {
  const origin = remote === null ? undefined : readRemote(remote);
  return (
    !origin || (origin.host === new URL(url).hostname && isSame(repository, origin.repository))
  );
}

function hostOf({ service, address }: StoredConnection): string {
  if (address) return new URL(address).hostname;
  return service === 'gitlab' ? 'gitlab.com' : 'github.com';
}

/** Both forges find a repository whatever case its name is written in. */
const isSame = (a: string, b: string | undefined) => a.toLowerCase() === b?.toLowerCase();

export function normalizeCheckoutPath(path: string): string {
  const collapsed = path.trim().replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

/** Whether a full path is what was asked for, which can start at the home folder. */
function isPlace(path: string, folder: string): boolean {
  const normalizedPath = normalizeCheckoutPath(path);
  const asked = normalizeCheckoutPath(folder);
  return asked.startsWith('/')
    ? normalizedPath === asked
    : normalizedPath.endsWith(`/${asked.replace(/^~\//, '')}`);
}

function noSuchProject() {
  return refused('not_found', 'This project does not exist in this workspace.');
}
