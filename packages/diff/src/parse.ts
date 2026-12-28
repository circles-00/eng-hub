import type { DiffLine, FileDiff, Hunk } from './model';

const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Reads the hunks of one file. Anything before the first hunk is skipped. */
export function parseHunks(patch: string): Hunk[] {
  return readHunks(patch.split('\n'), 0).hunks;
}

/** Reads the output of `git diff`. */
export function parseDiff(diff: string): FileDiff[] {
  const lines = diff.split('\n');
  const files: FileDiff[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? '';
    at += 1;
    if (!line.startsWith('diff --git ')) continue;
    const file = startFile(line);
    at = readHeader(lines, at, file);
    const { hunks, end } = readHunks(lines, at);
    file.hunks = hunks;
    at = end;
    files.push(file);
  }
  return files;
}

function readHunks(lines: string[], start: number): { hunks: Hunk[]; end: number } {
  const hunks: Hunk[] = [];
  let at = start;
  while (at < lines.length) {
    const line = lines[at] ?? '';
    if (line.startsWith('diff --git ')) break;
    at += 1;
    const header = hunkHeader.exec(line);
    if (!header) continue;
    const [, oldStart, oldCount = '1', newStart, newCount = '1', heading = ''] = header;
    const hunk: Hunk = {
      oldStart: Number(oldStart),
      oldCount: Number(oldCount),
      newStart: Number(newStart),
      newCount: Number(newCount),
      heading,
      lines: [],
    };
    at = readLines(lines, at, hunk);
    hunks.push(hunk);
  }
  return { hunks, end: at };
}

/** Goes by the counts in the header, because a changed line can itself look like a header. */
function readLines(lines: string[], start: number, hunk: Hunk): number {
  // Git counts from the line before when a side is empty.
  let oldLine = hunk.oldCount === 0 ? hunk.oldStart + 1 : hunk.oldStart;
  let newLine = hunk.newCount === 0 ? hunk.newStart + 1 : hunk.newStart;
  const oldEnd = oldLine + hunk.oldCount;
  const newEnd = newLine + hunk.newCount;
  let at = start;
  for (; at < lines.length; at += 1) {
    const line = lines[at] ?? '';
    if (line.startsWith('\\')) {
      const last = hunk.lines.at(-1);
      if (last) last.endsWithoutNewline = true;
      continue;
    }
    if (oldLine >= oldEnd && newLine >= newEnd) break;
    const kind = kindOf(line);
    // The patch was cut off.
    if (!kind || (line === '' && at === lines.length - 1)) break;
    hunk.lines.push({ kind, old: oldLine, new: newLine, text: line.slice(1) });
    if (kind !== 'added') oldLine += 1;
    if (kind !== 'removed') newLine += 1;
  }
  return at;
}

function kindOf(line: string): DiffLine['kind'] | undefined {
  // Some tools drop the space of an empty unchanged line.
  if (line === '' || line.startsWith(' ')) return 'same';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  return undefined;
}

function startFile(line: string): FileDiff {
  const [oldPath, path] = pathsFrom(line.slice('diff --git '.length));
  return {
    path,
    oldPath,
    status: 'modified',
    oldMode: undefined,
    newMode: undefined,
    binary: false,
    hunks: [],
  };
}

/** Git doesn't mark where the first path ends, but it only leaves that open when both are equal. */
function pathsFrom(text: string): [string, string] {
  const quoted = /^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/.exec(text);
  const middle = (text.length - 1) / 2;
  const [first, second] = quoted
    ? [quoted[1] ?? '', quoted[2] ?? '']
    : [text.slice(0, middle), text.slice(middle + 1)];
  return [withoutPrefix(first), withoutPrefix(second)];
}

function readHeader(lines: string[], start: number, file: FileDiff): number {
  let at = start;
  for (; at < lines.length; at += 1) {
    const line = lines[at] ?? '';
    if (line.startsWith('@@ ') || line.startsWith('diff --git ')) break;
    readHeaderLine(line, file);
  }
  return at;
}

function readHeaderLine(line: string, file: FileDiff): void {
  const after = (prefix: string) =>
    line.startsWith(prefix) ? line.slice(prefix.length) : undefined;
  const set = (prefix: string, use: (rest: string) => void) => {
    const rest = after(prefix);
    if (rest !== undefined) use(rest);
  };
  set('old mode ', (mode) => (file.oldMode = mode));
  set('new mode ', (mode) => (file.newMode = mode));
  set('new file mode ', (mode) => {
    file.status = 'added';
    file.newMode = mode;
  });
  set('deleted file mode ', (mode) => {
    file.status = 'removed';
    file.oldMode = mode;
  });
  for (const [verb, status] of [
    ['rename', 'renamed'],
    ['copy', 'copied'],
  ] as const) {
    set(`${verb} from `, (path) => {
      file.status = status;
      file.oldPath = unquote(path);
    });
    set(`${verb} to `, (path) => (file.path = unquote(path)));
  }
  set('--- ', (path) => {
    if (path !== '/dev/null') file.oldPath = withoutPrefix(withoutTab(path));
  });
  set('+++ ', (path) => {
    if (path !== '/dev/null') file.path = withoutPrefix(withoutTab(path));
  });
  if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
}

/** Git ends a path that contains a space with a tab. */
function withoutTab(path: string): string {
  return path.endsWith('\t') ? path.slice(0, -1) : path;
}

function withoutPrefix(path: string): string {
  return unquote(path).replace(/^[ab]\//, '');
}

const escapes: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };

/** Git quotes unusual paths as C does, writing other bytes as octal numbers. */
function unquote(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  const encoder = new TextEncoder();
  const bytes = [...path.slice(1, -1).matchAll(/\\([0-7]{3}|.)|[^\\]+/gs)].flatMap(
    ([text, escaped]) => {
      if (escaped === undefined) return [...encoder.encode(text)];
      if (/^\d/.test(escaped)) return [Number.parseInt(escaped, 8)];
      return [escapes[escaped] ?? escaped.charCodeAt(0)];
    },
  );
  return new TextDecoder().decode(new Uint8Array(bytes));
}
