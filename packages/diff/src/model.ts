export type Side = 'old' | 'new';

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  /** Line number before the change. For an added line, where it would have been. */
  old: number;
  /** Line number after the change. For a removed line, where it would be. */
  new: number;
  text: string;
  /** The file ends here without a line break. */
  endsWithoutNewline?: true;
}

export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  /** What git shows after the line numbers, usually the surrounding function. */
  heading: string;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  /** Differs from `path` when the file was renamed or copied. */
  oldPath: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied';
  oldMode: string | undefined;
  newMode: string | undefined;
  binary: boolean;
  hunks: Hunk[];
}

/** Whether the line exists on that side. */
export function isOn(line: DiffLine, side: Side): boolean {
  return line.kind === 'same' || line.kind === (side === 'old' ? 'removed' : 'added');
}
