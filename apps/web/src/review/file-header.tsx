import type { ChangedFile } from '@eng/contracts';
import { Badge, IconButton, Switch } from '@eng/ui';
import { ChevronDown, ChevronRight, MessageSquarePlus } from 'lucide-react';
import type { ReactNode } from 'react';
import { folderOf, nameOf } from './describe-place';
import styles from './file-header.module.css';
import { useReview } from './review-context';

const statuses = {
  added: 'New file',
  removed: 'Deleted',
  renamed: 'Renamed',
  copied: 'Copied',
  modified: undefined,
};

interface FileHeaderProps {
  file: ChangedFile;
  collapsed: boolean;
  onToggle: () => void;
  actions?: ReactNode;
}

export function FileHeader({ file, collapsed, onToggle, actions }: FileHeaderProps) {
  const { path, additions, deletions, omitted } = file;
  const folder = folderOf(path);
  return (
    <header className={styles.header}>
      <IconButton
        label={collapsed ? 'Show the lines' : 'Hide the lines'}
        icon={collapsed ? ChevronRight : ChevronDown}
        onClick={onToggle}
      />
      <h2 className={styles.path} title={path}>
        {folder && <span className={styles.folder}>{folder}/</span>}
        <span className={styles.name}>{nameOf(path)}</span>
      </h2>
      <FileBadges file={file} />
      {omitted !== 'unchanged' && (
        <span className={styles.size}>
          +{additions} −{deletions}
        </span>
      )}
      <span className={styles.actions}>{actions}</span>
    </header>
  );
}

export function FileBadges({ file: { status, generated, sinceLook } }: { file: ChangedFile }) {
  const name = statuses[status];
  return (
    <span className={styles.badges}>
      {name && <Badge>{name}</Badge>}
      {generated && <Badge>Generated</Badge>}
      {(sinceLook === 'changed' || sinceLook === 'new') && <Badge>Changed since you looked</Badge>}
    </span>
  );
}

interface FileActionsProps {
  file: ChangedFile;
  onViewed: (viewed: boolean) => void;
}

export function FileActions({ file, onViewed }: FileActionsProps) {
  const { canEdit, startComment } = useReview();
  if (!canEdit) return null;
  return (
    <>
      <IconButton
        label="Comment on the file"
        icon={MessageSquarePlus}
        onClick={() => startComment({ kind: 'file', path: file.path })}
      />
      <Switch
        label="Viewed"
        checked={file.viewed}
        onChange={(event) => onViewed(event.target.checked)}
      />
    </>
  );
}
