import {
  type DefaultRuleName,
  defaultRuleNames,
  type InheritedItem,
  type LibraryItemDetail,
  type LibraryKind,
  type Project,
  type ProjectChange,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { StoredItem, StoredProjectItem } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { defaultRuleText } from './default-rules';
import {
  addItem,
  byName,
  describeItem,
  isSameName,
  type Library,
  mainPath,
  noSuchItem,
  textFile,
  workspaceItems,
} from './items';

type Named = Pick<StoredItem, 'kind' | 'name'>;

/** What a project has of its own, whether or not the workspace has something of that name. */
export function projectLibrary(
  workspace: WorkspaceContext,
  shared: Library,
  { id: projectId, repository }: Project,
): Library {
  const { projectLibrary: all, audit, atomically } = workspace;
  const own = ({ projectId: other, isOff }: StoredProjectItem) => other === projectId && !isOff;
  return {
    items: {
      list: () => all.list().filter(own),
      find(id) {
        const item = all.find(id);
        return item && own(item) ? item : undefined;
      },
      save(item) {
        const before = all.find(item.id);
        const switchedOff = findChange(workspace, projectId, item);
        if (switchedOff?.isOff) all.remove(switchedOff.id);
        const replaces = before?.replaces ?? insteadOf(workspace, shared, item) !== null;
        all.save({ ...item, projectId, isOff: false, replaces });
      },
      remove: (id) => all.remove(id),
    },
    change: (action, name, work) =>
      atomically(() => {
        work();
        audit.record(action, `${name} in ${repository}`);
      }),
  };
}

export function listProjectLibrary(
  workspace: WorkspaceContext,
  shared: Library,
  { id: projectId }: Project,
): { changes: ProjectChange[]; inherited: InheritedItem[] } {
  const above = workspaceItems(workspace, shared);
  const changes = workspace.projectLibrary.list().filter((item) => item.projectId === projectId);
  return {
    changes: changes
      .map((item): ProjectChange => {
        const over = insteadOf(workspace, shared, item);
        const described = describeItem(item);
        if (item.isOff) {
          const left = above.find((other) => isSameName(other, item));
          const description = left ? describeItem(left).description : '';
          return { ...described, description, change: 'off', insteadOf: over };
        }
        const change = over !== null || item.replaces ? 'replaced' : 'added';
        return { ...described, change, insteadOf: over };
      })
      .sort(byName),
    inherited: above
      .filter((item) => !changes.some((change) => isSameName(change, item)))
      .map((item) => ({ ...describeItem(item), shared: !workspace.library.find(item.id) })),
  };
}

/** Gives the project a copy of what it inherits, which no longer follows the workspace. */
export function replaceInProject(
  workspace: WorkspaceContext,
  shared: Library,
  clock: Clock,
  project: Project,
  { kind, name }: Named,
): Result<LibraryItemDetail> {
  const above = workspaceItems(workspace, shared).find((item) => isSameName(item, { kind, name }));
  const files =
    above?.files ??
    (isDefaultRule({ kind, name })
      ? [textFile(mainPath({ kind, name }), defaultRuleText(name as DefaultRuleName))]
      : undefined);
  if (!files) return noSuchItem();
  return addItem(projectLibrary(workspace, shared, project), clock, { kind, name, files });
}

/** Makes the project go without an item of the workspace, or takes that back. */
export function switchInProject(
  workspace: WorkspaceContext,
  shared: Library,
  clock: Clock,
  { id: projectId, repository }: Project,
  { kind, name, on }: { kind: LibraryKind; name: string; on: boolean },
): Result<{ done: true }> {
  const { projectLibrary: all, audit, atomically } = workspace;
  const change = findChange(workspace, projectId, { kind, name });
  if (change && !change.isOff) {
    const before = insteadOf(workspace, shared, { kind, name });
    return refused(
      'conflict',
      before
        ? `This project has its own version of ${name}. Go back to ${before === 'default' ? 'the default' : "the workspace's"} first.`
        : `Only this project has ${name}. Delete it there instead.`,
    );
  }
  if (Boolean(change) !== on) return done({ done: true });
  if (!on && !workspaceItems(workspace, shared).some((item) => isSameName(item, { kind, name }))) {
    return noSuchItem();
  }
  atomically(() => {
    if (change) all.remove(change.id);
    else {
      const changedAt = clock.now().toISOString();
      const item = { id: newId(), kind, name, files: [], changedAt };
      all.save({ ...item, projectId, isOff: true, replaces: true });
    }
    audit.record(on ? 'project_item_on' : 'project_item_off', `${name} in ${repository}`);
  });
  return done({ done: true });
}

const findChange = ({ projectLibrary: all }: WorkspaceContext, projectId: string, named: Named) =>
  all.list().find((item) => item.projectId === projectId && isSameName(item, named));

function insteadOf(
  workspace: WorkspaceContext,
  shared: Library,
  named: Named,
): ProjectChange['insteadOf'] {
  if (workspaceItems(workspace, shared).some((item) => isSameName(item, named))) return 'workspace';
  return isDefaultRule(named) ? 'default' : null;
}

const isDefaultRule = ({ kind, name }: Named) =>
  kind === 'rule' && defaultRuleNames.some((each) => each === name);
