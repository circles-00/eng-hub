import type {
  LibraryItem,
  LibraryItemDetail,
  LibraryKind,
  SharedLibraryItem,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { Records, StoredItem, StoredItemFile } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

/** Bounds what one item adds to every copy on every machine. */
export const itemLimits = { files: 100, bytes: 1_000_000 };

/** A place that holds items: a workspace, or the library that all of them share. */
export interface Library {
  items: Records<StoredItem>;
  /** Keeps a change together with its audit entry. */
  change(
    action: 'item_added' | 'item_changed' | 'item_removed',
    name: string,
    work: () => void,
  ): void;
}

export function workspaceLibrary({ library, audit, atomically }: WorkspaceContext): Library {
  return {
    items: library,
    change: (action, name, work) =>
      atomically(() => {
        work();
        audit.record(action, name);
      }),
  };
}

/** It is not about any one workspace. The hub writes what is done to it in the log of each. */
export function sharedLibrary(items: Records<StoredItem>): Library {
  return { items, change: (_action, _name, work) => work() };
}

export function listLibrary(
  workspace: WorkspaceContext,
  shared: Library,
): { items: LibraryItem[]; shared: SharedLibraryItem[] } {
  const own = workspace.library.list();
  const on = new Set(workspace.sharedItemsOn.list().map(({ id }) => id));
  return {
    items: own.map(describeItem).sort(byName),
    shared: shared.items
      .list()
      .map((item) => ({
        ...describeItem(item),
        on: on.has(item.id),
        replaced: own.some((other) => isSameName(other, item)),
      }))
      .sort(byName),
  };
}

/**
 * The items that reach reviews and agents: those of the project they work in, and those of the
 * workspace that the project neither replaces nor switched off.
 */
export function itemsInUse(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
): StoredItem[] {
  const inherited = workspaceItems(workspace, shared);
  if (projectId === null) return inherited;
  const changes = workspace.projectLibrary.list().filter((item) => item.projectId === projectId);
  return [
    ...changes.filter(({ isOff }) => !isOff),
    ...inherited.filter((item) => !changes.some((change) => isSameName(change, item))),
  ].sort(byName);
}

/** The workspace's own, and shared ones that it switched on. */
export function workspaceItems(workspace: WorkspaceContext, shared: Library): StoredItem[] {
  const own = workspace.library.list();
  const on = new Set(workspace.sharedItemsOn.list().map(({ id }) => id));
  const others = shared.items
    .list()
    .filter((item) => on.has(item.id) && !own.some((other) => isSameName(other, item)));
  return [...own, ...others].sort(byName);
}

export function switchSharedItem(
  workspace: WorkspaceContext,
  shared: Library,
  { itemId, on }: { itemId: string; on: boolean },
): Result<{ done: true }> {
  const item = shared.items.find(itemId);
  if (!item) return noSuchItem();
  workspace.atomically(() => {
    if (on) workspace.sharedItemsOn.save({ id: itemId });
    else workspace.sharedItemsOn.remove(itemId);
    workspace.audit.record(on ? 'shared_item_on' : 'shared_item_off', item.name);
  });
  return done({ done: true });
}

export function createItem(
  library: Library,
  clock: Clock,
  { kind, name, description }: { kind: LibraryKind; name: string; description: string },
): Result<LibraryItemDetail> {
  // A JSON string is also a YAML string.
  const front = `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n`;
  const content = kind === 'rule' ? `${description}\n` : front;
  return addItem(library, clock, {
    kind,
    name,
    files: [textFile(mainPath({ kind, name }), content)],
  });
}

export function addItem(
  library: Library,
  clock: Clock,
  item: Pick<StoredItem, 'kind' | 'name' | 'files'>,
): Result<LibraryItemDetail> {
  if (library.items.list().some((other) => isSameName(other, item))) {
    return refused('conflict', `There already is ${kindNames[item.kind]} called ${item.name}.`);
  }
  const conflict = findPathConflict(
    item.kind,
    item.files.map(({ path }) => path),
  );
  if (conflict) return refused('invalid', conflict);
  const added: StoredItem = { ...item, id: newId(), changedAt: clock.now().toISOString() };
  library.change('item_added', item.name, () => library.items.save(added));
  return done(describeInFull(added));
}

export function readItem({ items }: Library, id: string): Result<LibraryItemDetail> {
  const item = items.find(id);
  return item ? done(describeInFull(item)) : noSuchItem();
}

/** Changes a file, or adds it. */
export function saveItemFile(
  library: Library,
  clock: Clock,
  id: string,
  { path, text, basedOn }: { path: string; text: string; basedOn: string },
): Result<LibraryItemDetail> {
  const item = library.items.find(id);
  if (!item) return noSuchItem();
  if (item.changedAt !== basedOn) {
    return refused(
      'conflict',
      'This was changed elsewhere since you opened it. Nothing was saved.',
    );
  }
  if (path !== mainPath(item) && item.kind !== 'skill') {
    return refused('invalid', 'Only a skill can have more than one file.');
  }
  const problem = findProblem(item, path, text);
  if (problem) return refused('invalid', problem);
  const files = item.files.some((file) => file.path === path)
    ? item.files.map((file) => (file.path === path ? textFile(path, text) : file))
    : [...item.files, textFile(path, text)];
  const conflict = findPathConflict(
    item.kind,
    files.map((file) => file.path),
  );
  if (conflict) return refused('invalid', conflict);
  if (files.length > itemLimits.files || sizeOf(files) > itemLimits.bytes) {
    return refused('invalid', 'A skill can hold up to 100 files and 1 MB.');
  }
  return saveFiles(library, clock, item, files);
}

export function removeItemFile(
  library: Library,
  clock: Clock,
  id: string,
  path: string,
): Result<LibraryItemDetail> {
  const item = library.items.find(id);
  if (!item?.files.some((file) => file.path === path)) return noSuchItem();
  if (path === mainPath(item)) {
    return refused('invalid', 'This is the main file. Remove the whole item instead.');
  }
  return saveFiles(
    library,
    clock,
    item,
    item.files.filter((file) => file.path !== path),
  );
}

export function removeItem(
  library: Library,
  id: string,
  basedOn: string | undefined,
): Result<{ done: true }> {
  const item = library.items.find(id);
  if (!item) return noSuchItem();
  if (basedOn !== undefined && item.changedAt !== basedOn) {
    return refused(
      'conflict',
      'This was changed elsewhere since you opened it. Nothing was deleted.',
    );
  }
  library.change('item_removed', item.name, () => library.items.remove(id));
  return done({ done: true });
}

export function textFile(path: string, content: string): StoredItemFile {
  return { path, content, encoding: 'utf8' };
}

export const bytesOf = ({ content, encoding }: StoredItemFile) =>
  new Uint8Array(Buffer.from(content, encoding));

const kindNames: Record<LibraryKind, string> = {
  rule: 'a rule',
  skill: 'a skill',
  agent: 'an agent profile',
};

/** The one file that every item of this kind has. */
export function mainPath({ kind, name }: Pick<StoredItem, 'kind' | 'name'>): string {
  return kind === 'skill' ? 'SKILL.md' : `${name}.md`;
}

function saveFiles(library: Library, clock: Clock, item: StoredItem, files: StoredItemFile[]) {
  // Later than before even within a millisecond, as `basedOn` compares it.
  const at = Math.max(clock.now().getTime(), Date.parse(item.changedAt) + 1);
  const changed = { ...item, files, changedAt: new Date(at).toISOString() };
  library.change('item_changed', item.name, () => library.items.save(changed));
  return done(describeInFull(changed));
}

/** A file cannot live at a path whose parent folder is another file, or under SKILL.md/. */
function findPathConflict(kind: LibraryKind, paths: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const path of paths) {
    if (kind === 'skill' && path.startsWith('SKILL.md/')) {
      return 'A file cannot be inside SKILL.md.';
    }
    if (seen.has(path)) return `There are two files called ${path}.`;
    seen.add(path);
  }
  for (const path of seen) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const parent = parts.slice(0, i).join('/');
      if (seen.has(parent)) {
        return `${path} cannot be inside ${parent}, because ${parent} is already a file.`;
      }
    }
  }
  return undefined;
}

/** Claude leaves out an agent profile without these, and says so nowhere. */
function findProblem(item: StoredItem, path: string, text: string): string | undefined {
  if (item.kind !== 'agent' || path !== mainPath(item)) return undefined;
  return frontValue(text, 'name') && frontValue(text, 'description')
    ? undefined
    : 'An agent profile starts with its name and description, between two lines of three dashes.';
}

export function describeItem(item: StoredItem): LibraryItem {
  const { id, kind, name, changedAt } = item;
  const text = item.files.find(({ path }) => path === mainPath(item))?.content ?? '';
  const description =
    kind === 'rule'
      ? text.split('\n').find((line) => line.trim() !== '' && !line.startsWith('#'))
      : frontValue(text, 'description');
  return { id, kind, name, changedAt, description: (description ?? '').trim().slice(0, 300) };
}

function describeInFull(item: StoredItem): LibraryItemDetail {
  const main = mainPath(item);
  const files = item.files
    .map((file) => ({
      path: file.path,
      text: file.encoding === 'utf8' ? file.content : null,
      size: bytesOf(file).length,
    }))
    .sort(
      (a, b) => Number(b.path === main) - Number(a.path === main) || (a.path < b.path ? -1 : 1),
    );
  return { ...describeItem(item), files };
}

/** One value of the settings at the top of a Markdown file. */
function frontValue(text: string, key: string): string | undefined {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const found =
    front && new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(front)?.[1];
  // Long ones are written over several lines, after a sign that says how to join them.
  const value = found
    ?.replace(/^[>|][+-]?/, '')
    .replaceAll(/\s+/g, ' ')
    .trim();
  return value?.replace(/^(["'])(.*)\1$/, '$2').replaceAll('\\"', '"');
}

export function sizeOf(files: readonly StoredItemFile[]): number {
  return files.reduce((size, file) => size + bytesOf(file).length, 0);
}

export const isSameName = (
  a: Pick<StoredItem, 'kind' | 'name'>,
  b: Pick<StoredItem, 'kind' | 'name'>,
) => a.kind === b.kind && a.name === b.name;

export const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);

export function noSuchItem() {
  return refused('not_found', 'This does not exist here any more.');
}
