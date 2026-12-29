import { createHash } from 'node:crypto';
import {
  type AgentTool,
  agentTools,
  itemNameSchema,
  itemPathSchema,
  type LibraryItemDetail,
  type Machine,
} from '@eng/contracts';
import { describeMachine, type MachineServices } from '../machines/machines';
import { noSuchMachine, refusedByMachine } from '../machines/problems';
import type { FolderFile } from '../ports/machines';
import type { StoredItem, StoredItemFile, StoredMachine } from '../ports/records';
import type { ReviewLibrary } from '../ports/review-engine';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { noSuchProject } from '../reviews/projects';
import {
  addItem,
  bytesOf,
  describeItem,
  itemLimits,
  itemsInUse,
  type Library,
  mainPath,
  workspaceLibrary,
} from './items';

export interface LibraryServices extends MachineServices {
  shared: Library;
}

/**
 * What a machine gets: a folder that Claude loads as a plugin. Claude reads no rules from
 * plugins, so they are in `rules.md`, for its system prompt. `AGENTS.md` says the same to the other
 * tools, and which skills there are.
 */
function libraryFiles(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
): FolderFile[] {
  const items = itemsInUse(workspace, shared, projectId);
  const encode = (text: string) => new Uint8Array(Buffer.from(text));
  const manifest = {
    name: 'eng-system',
    version: '1.0.0',
    description: 'Skills and agent profiles of one workspace. Written by the hub.',
    author: { name: 'eng-system' },
  };
  return [
    {
      path: '.claude-plugin/plugin.json',
      content: encode(`${JSON.stringify(manifest, null, 2)}\n`),
    },
    { path: 'rules.md', content: encode(rulesOf(items)) },
    { path: 'AGENTS.md', content: encode(instructionsOf(items)) },
    ...items.flatMap(({ kind, name, files }) =>
      kind === 'rule'
        ? []
        : files.map((file) => ({
            path: kind === 'skill' ? skillPath(name, file.path) : `agents/${file.path}`,
            content: bytesOf(file),
          })),
    ),
  ];
}

function instructionsOf(items: readonly StoredItem[]): string {
  const skills = items
    .filter(({ kind }) => kind === 'skill')
    .map(
      (item) =>
        `- ${item.name}: ${describeItem(item).description}\n  File: ${skillPath(item.name, mainPath(item))}\n`,
    );
  const catalogue = [
    '# Skills\n\nThese are instructions for certain kinds of work. When one fits what you are doing, read its file first and follow it. The files are relative to the folder of this file, and files that a skill names are relative to its own.\n\n',
    ...skills,
  ];
  return [rulesOf(items), skills.length > 0 ? catalogue.join('') : ''].filter(Boolean).join('\n');
}

/** Codex gets them as one argument, and Antigravity cuts off what is longer. */
const longestInstructions = { codex: 90_000, agy: 24_000 };

/** What of its library an agent with this tool goes without, for the user to know. */
export function notGiven(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
  tool: AgentTool,
): string | null {
  if (tool === 'claude') return null;
  const items = itemsInUse(workspace, shared, projectId);
  const { name } = agentTools[tool];
  if (Buffer.byteLength(instructionsOf(items)) > longestInstructions[tool]) {
    return `The rules and skills are too long for ${name}, so it does not follow all of them.`;
  }
  const profiles = items.filter(({ kind }) => kind === 'agent').map((item) => item.name);
  return profiles.length > 0
    ? `${name} has no use for agent profiles, so it works without ${profiles.join(', ')}.`
    : null;
}

/** The same rules and skills in words, for the tools that don't load such a folder. */
export function reviewLibrary(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
  workspaceFolder: string,
): ReviewLibrary {
  const items = itemsInUse(workspace, shared, projectId);
  return {
    folder: `${workspaceFolder}/${libraryFolder(projectId)}`,
    rules: rulesOf(items),
    skills: items
      .filter(({ kind }) => kind === 'skill')
      .map((item) => ({
        name: item.name,
        description: describeItem(item).description,
        path: skillPath(item.name, mainPath(item)),
        otherFiles: item.files
          .filter(({ encoding }) => encoding !== 'utf8')
          .map(({ path }) => skillPath(item.name, path)),
      })),
  };
}

/**
 * In the workspace's folder on a machine. Each project has a copy of its own, so that sending one
 * leaves alone what an agent of another project reads.
 */
export const libraryFolder = (projectId: string | null) =>
  projectId === null ? 'library' : `library-${projectId}`;

const skillPath = (name: string, path: string) => `skills/${name}/${path}`;

function rulesOf(items: readonly StoredItem[]): string {
  return items
    .filter(({ kind }) => kind === 'rule')
    .map(({ name, files: [file] }) => `# Rule: ${name}\n\n${file?.content.trim() ?? ''}\n`)
    .join('\n');
}

const syncLocks = new Map<string, Promise<void>>();

/** Runs one sync at a time for the same workspace and machine so replacements never collide. */
async function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = syncLocks.get(key) ?? Promise.resolve();
  const { promise: release, resolve } = Promise.withResolvers<void>();
  const tail = previous.then(() => release);
  syncLocks.set(key, tail);
  await previous;
  try {
    return await work();
  } finally {
    resolve();
    if (syncLocks.get(key) === tail) syncLocks.delete(key);
  }
}

/** Makes the copy for one project, or for work outside of projects, what it is now. */
export async function sendLibrary(
  workspace: WorkspaceContext,
  services: LibraryServices,
  machineId: string,
  projectId: string | null,
): Promise<Result<Machine>> {
  return oneAtATime(`${workspace.id}\0${machineId}`, async () => {
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const project = projectId === null ? undefined : workspace.projects.find(projectId);
    if (projectId !== null && !project) return noSuchProject();
    const subject = project ? `${machine.device}, for ${project.repository}` : machine.device;
    const files = libraryFiles(workspace, services.shared, projectId);
    const written = await services.machines.executor.writeFolder(
      machine,
      `${workspace.id}/${libraryFolder(projectId)}`,
      files,
    );
    if (!written.ok) {
      workspace.audit.record('library_not_synced', subject);
      return refusedByMachine(written.problem, machine);
    }
    const now = workspace.machines.find(machineId);
    if (!now) return noSuchMachine();
    // Nothing would use this copy, or bring it up to date, if the project is gone by now.
    if (projectId !== null && !workspace.projects.find(projectId)) return noSuchProject();
    const sent = { at: services.clock.now().toISOString(), fingerprint: fingerprintOf(files) };
    const after: StoredMachine =
      projectId === null
        ? { ...now, library: sent }
        : { ...now, projectLibraries: { ...now.projectLibraries, [projectId]: sent } };
    workspace.atomically(() => {
      workspace.machines.save(after);
      workspace.audit.record('library_synced', subject);
    });
    return done(describeMachine(workspace, services, after));
  });
}

/** Sends it only when the machine has none or an older one. */
export async function bringLibrary(
  workspace: WorkspaceContext,
  services: LibraryServices,
  machineId: string,
  projectId: string | null,
): Promise<Result<void>> {
  const machine = workspace.machines.find(machineId);
  if (!machine) return noSuchMachine();
  const sent = projectId === null ? machine.library : machine.projectLibraries?.[projectId];
  if (sent?.fingerprint === currentLibrary(workspace, services.shared, projectId)) {
    return done(undefined);
  }
  const result = await sendLibrary(workspace, services, machineId, projectId);
  return result.ok ? done(undefined) : result;
}

/** Makes every copy that a machine has of this workspace's rules and skills what it is now. */
export async function syncLibrary(
  workspace: WorkspaceContext,
  services: LibraryServices,
  machineId: string,
): Promise<Result<Machine>> {
  const copies = workspace.machines.find(machineId)?.projectLibraries ?? {};
  for (const projectId of Object.keys(copies)) {
    const sent = await sendLibrary(workspace, services, machineId, projectId);
    if (!sent.ok) return sent;
  }
  return sendLibrary(workspace, services, machineId, null);
}

/** Identifies what a machine would get now, to compare with what it has. */
export function currentLibrary(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
): string {
  return fingerprintOf(libraryFiles(workspace, shared, projectId));
}

export async function importSkill(
  workspace: WorkspaceContext,
  { machines, shared, clock }: LibraryServices,
  { machineId, folder, to }: { machineId: string; folder: string; to: 'workspace' | 'shared' },
): Promise<Result<{ item: LibraryItemDetail; leftOut: number }>> {
  const machine = workspace.machines.find(machineId);
  if (!machine) return noSuchMachine();
  const failImport = (result: Result<never>) => {
    workspace.audit.record('skill_not_imported', `${folder} from ${machine.device}`);
    return result;
  };
  const read = await machines.executor.readFolder(machine, folder, itemLimits);
  if (!read.ok) {
    return failImport(
      read.problem === 'too_much_output'
        ? refused('invalid', 'This folder is too large. A skill can hold up to 100 files and 1 MB.')
        : refusedByMachine(read.problem, machine),
    );
  }
  const { files, leftOut } = read.value;
  if (!files.some(({ path }) => path === 'SKILL.md')) {
    return failImport(
      refused('invalid', 'This folder is not a skill. It has no SKILL.md, or only a link to one.'),
    );
  }
  const unusable = files.find(({ path }) => itemPathSchema.safeParse(path).data !== path);
  if (unusable) {
    return failImport(
      refused('invalid', `Rename this file first: ${JSON.stringify(unusable.path)}`),
    );
  }
  const name = itemNameSchema.safeParse(nameFrom(folder));
  if (!name.success) {
    return failImport(refused('invalid', 'Give the folder a name with letters or digits first.'));
  }

  const library = to === 'shared' ? shared : workspaceLibrary(workspace);
  const added = addItem(library, clock, {
    kind: 'skill',
    name: name.data,
    files: files.map(toStoredFile),
  });
  if (!added.ok) return failImport(added);
  workspace.audit.record('skill_imported', `${name.data} from ${machine.device}`);
  return done({ item: added.value, leftOut });
}

const nameFrom = (folder: string) =>
  (folder.replace(/\/+$/, '').split('/').at(-1) ?? '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')
    .slice(0, 64);

function toStoredFile({ path, content }: FolderFile): StoredItemFile {
  const bytes = Buffer.from(content);
  const text = bytes.toString('utf8');
  // Text is only what comes back the same.
  return !text.includes('\0') && Buffer.from(text).equals(bytes)
    ? { path, content: text, encoding: 'utf8' }
    : { path, content: bytes.toString('base64'), encoding: 'base64' };
}

function fingerprintOf(files: readonly FolderFile[]): string {
  const hash = createHash('sha256');
  for (const { path, content } of files)
    hash.update(`${path}\0${content.length}\0`).update(content);
  return hash.digest('hex');
}
