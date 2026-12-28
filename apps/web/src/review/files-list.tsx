import type { ChangedFile } from '@eng/contracts';
import { StatusMark } from '@eng/ui';
import type { Notes } from './collect-notes';
import { isUndecided } from './collect-notes';
import { folderOf, nameOf } from './describe-place';
import { FileBadges } from './file-header';
import styles from './side-lists.module.css';

interface FilesListProps {
  files: readonly ChangedFile[];
  notes: Notes;
  current: string | undefined;
  onOpen: (path: string) => void;
}

export function FilesList({ files, notes, current, onOpen }: FilesListProps) {
  return (
    <ul className={styles.list} aria-label="Files">
      {files.map((file) => (
        <li key={file.path}>
          <button
            type="button"
            className={styles.item}
            aria-current={file.path === current || undefined}
            onClick={() => onOpen(file.path)}
          >
            <span className={styles.name}>{nameOf(file.path)}</span>
            <span className={styles.size}>
              +{file.additions} −{file.deletions}
            </span>
            <span className={styles.folder}>{folderOf(file.path)}</span>
            <span className={styles.facts}>
              <FileBadges file={file} />
              <Said file={file} notes={notes} />
              {file.viewed && <StatusMark kind="success">Viewed</StatusMark>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Said({ file, notes }: { file: ChangedFile; notes: Notes }) {
  const own = notes.get(file.path) ?? [];
  const undecided = own.filter((note) => note.kind === 'remark' && isUndecided(note.remark)).length;
  const comments = own.filter(
    (note) => note.kind === 'thread' || (note.kind === 'remark' && note.remark.author === 'user'),
  ).length;
  const parts = [
    undecided > 0 && `${undecided} to decide`,
    comments > 0 && (comments === 1 ? '1 comment' : `${comments} comments`),
  ].filter(Boolean);
  return parts.length > 0 && <span className={styles.said}>{parts.join(', ')}</span>;
}
