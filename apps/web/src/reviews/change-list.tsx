import type { Change, ChangeListName } from '@eng/contracts';
import {
  Badge,
  Button,
  Checkbox,
  ExternalIconLink,
  List,
  ListGroup,
  ListRow,
  StatusMark,
} from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { FolderPlus } from 'lucide-react';
import { type PointerEvent, useId, useRef } from 'react';
import { FixConflicts } from '../agents/fix-conflicts';
import { formatAgo } from '../shared/format-time';
import { useWorkspace } from '../shell/workspace';
import { ChangeLabels } from './change-labels';
import type { ChangeGroup } from './change-lists';
import styles from './reviews-page.module.css';

const checks = {
  passed: <StatusMark kind="success">Checks passed</StatusMark>,
  failed: <StatusMark kind="failure">Checks failed</StatusMark>,
  running: <StatusMark kind="progress">Checks running</StatusMark>,
  none: <StatusMark kind="idle">No checks</StatusMark>,
  unknown: <StatusMark kind="off">Checks unknown</StatusMark>,
};

const reviews = { new: 'New', updated: 'Updated', waiting: 'Waiting on author' };

export const forgeNames = { github: 'GitHub', gitlab: 'GitLab' };

export const markOf = (service: Change['service']) => (service === 'github' ? '#' : '!');

interface Selection {
  selected: ReadonlySet<string>;
  /** `range` is true when Shift was held. */
  onSelect: (id: string, range: boolean) => void;
  onSelectGroup: (ids: string[]) => void;
}

interface ChangeListProps {
  groups: ChangeGroup[];
  list: ChangeListName;
  selection: Selection | undefined;
  onAddProject: ((group: ChangeGroup) => void) | undefined;
  /** The repository that is being added. */
  adding: string | undefined;
}

export function ChangeList({ groups, list, selection, onAddProject, adding }: ChangeListProps) {
  return (
    <List label="Changes">
      {groups.map((group) => {
        const { connectionId, repository, projectId, changes } = group;
        const ids = changes.map(({ id }) => id);
        return (
          <ListGroup
            key={`${connectionId} ${repository}`}
            title={repository}
            count={changes.length}
            select={
              selection && (
                <Checkbox
                  label={`Select all in ${repository}`}
                  hideLabel
                  checked={ids.every((id) => selection.selected.has(id))}
                  onChange={() => selection.onSelectGroup(ids)}
                />
              )
            }
            action={
              !projectId &&
              !selection &&
              onAddProject && (
                <Button
                  variant="quiet"
                  icon={FolderPlus}
                  aria-label={`Add as project: ${repository}`}
                  pending={adding === repository}
                  onClick={() => onAddProject(group)}
                >
                  Add as project
                </Button>
              )
            }
          >
            {changes.map((change) => (
              <ChangeRow key={change.id} change={change} list={list} selection={selection} />
            ))}
          </ListGroup>
        );
      })}
    </List>
  );
}

interface ChangeRowProps {
  change: Change;
  list: ChangeListName;
  selection: Selection | undefined;
}

function ChangeRow({ change, list, selection }: ChangeRowProps) {
  const { id: workspaceId } = useWorkspace();
  const checkboxId = useId();
  const withShift = useRef(false);
  const { id, title, size, service } = change;
  const notePointer = (event: PointerEvent) => {
    withShift.current = event.shiftKey;
  };

  return (
    <ListRow
      opener={
        selection ? (
          // biome-ignore lint/a11y/noLabelWithoutControl: `ListRow` fills it, and it names the box.
          <label htmlFor={checkboxId} className={styles.unselectable} onPointerDown={notePointer} />
        ) : (
          <Link
            to="/w/$workspaceId/reviews/$changeId"
            params={{ workspaceId, changeId: id }}
            search={{ list }}
          />
        )
      }
      select={
        selection && (
          <Checkbox
            id={checkboxId}
            label={title}
            hideLabel
            checked={selection.selected.has(id)}
            onPointerDown={notePointer}
            onChange={() => {
              selection.onSelect(id, withShift.current);
              withShift.current = false;
            }}
          />
        )
      }
      mark={checks[change.checks]}
      title={title}
      detail={describe(change)}
      flows
      action={
        !selection && (
          <>
            {change.conflicts && <FixConflicts change={change} />}
            <ExternalIconLink label={`Open on ${forgeNames[service]}`} href={change.url} />
          </>
        )
      }
      meta={
        <span className={styles.facts}>
          <span className={styles.state}>
            <ChangeLabels change={change} />
            {change.review && !change.mine && <Badge>{reviews[change.review]}</Badge>}
            {change.returned && <Badge>Asked again</Badge>}
            {change.draft && <Badge>Draft</Badge>}
            {change.drafts > 0 && <Badge>{`${change.drafts} to post`}</Badge>}
            {change.aiReview?.state === 'running' && (
              <StatusMark kind="progress">AI reviewing</StatusMark>
            )}
            {change.aiReview?.state === 'finished' && (
              <Badge>
                {change.aiReview.findings === 0
                  ? 'AI ready'
                  : change.aiReview.findings === 1
                    ? 'AI: 1 finding'
                    : `AI: ${change.aiReview.findings} findings`}
              </Badge>
            )}
            {(change.aiReview?.state === 'failed' || change.aiReview?.state === 'interrupted') && (
              <StatusMark kind="attention">AI stopped</StatusMark>
            )}
          </span>
          <span className={styles.size}>{size && describeSize(size)}</span>
        </span>
      }
    />
  );
}

function describe({ service, number, author, createdAt, request }: Change): string {
  const about = `${markOf(service)}${number} by ${author}, opened ${formatAgo(createdAt)}`;
  if (!request) return about;
  const asked = request.groups.length > 0 ? request.groups.join(', ') : 'you';
  return `${about}. Asked: ${asked}`;
}

export function describeSize({ files, additions, deletions }: NonNullable<Change['size']>): string {
  return `${files === 1 ? '1 file' : `${files} files`} +${additions} −${deletions}`;
}
