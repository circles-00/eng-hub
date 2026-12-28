import type { FolderFile, MachineAccess, MachineExecutor, MachineResult } from '@eng/core';
import { findFolder, noFolderExit, script } from './shell';
import { packTar, unpackTar } from './tar';

type Run = Pick<MachineExecutor, 'run'>;

const timeoutMs = 30_000;
const linkExit = 91;

/**
 * The new folder is made beside the old one and takes its place once it is complete, so nobody
 * sees half of it. An atomic lock directory serializes the swap so concurrent runs never move
 * `new` inside `target`. `mv` and `rm` act on a link itself and never on what it leads to.
 */
const replaceFolder = `
set -eu
umask 077
root=$HOME/.local/share/eng-system
target=$root/$1
count=$2
shift 2
parent=\${target%/*}
name=\${target##*/}
if [ -L "$root" ] || [ -L "$parent" ]; then exit ${linkExit}; fi
mkdir -p "$parent"
work=$(mktemp -d "$parent/.new.XXXXXX")
lock=$parent/.$name.lock
locked=0
cleanup() {
  [ "$locked" -eq 1 ] && rmdir "$lock" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
mkdir "$work/new"
tar -xf - -C "$work/new"
[ "$(find "$work/new" -type f | wc -l)" -eq "$count" ]
for file in "$@"; do chmod u+x "$work/new/$file"; done
tries=0
while ! mkdir "$lock" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 400 ] || exit 1
  sleep 0.05 2>/dev/null || sleep 1
done
locked=1
if [ -e "$target" ] || [ -L "$target" ]; then mv "$target" "$work/old"; fi
mv "$work/new" "$target" || {
  [ ! -e "$work/old" ] || mv "$work/old" "$target"
  exit 1
}
`;

const writingFolders = new Map<string, Promise<void>>();

async function serializeWrite<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = writingFolders.get(key) ?? Promise.resolve();
  const { promise: release, resolve } = Promise.withResolvers<void>();
  const tail = previous.then(() => release);
  writingFolders.set(key, tail);
  await previous;
  try {
    return await work();
  } finally {
    resolve();
    if (writingFolders.get(key) === tail) writingFolders.delete(key);
  }
}

export async function writeFolder(
  { run }: Run,
  machine: MachineAccess,
  place: string,
  files: readonly FolderFile[],
): Promise<MachineResult<void>> {
  for (const path of [place, ...files.map((file) => file.path)]) {
    if (!isInside(path)) throw new Error(`Not a path inside a folder: ${path}`);
  }
  return serializeWrite(`${machine.id}\0${place}`, async () => {
    const programs = files.filter(({ content }) => content[0] === 0x23 && content[1] === 0x21);
    const result = await run(machine, {
      ...script(replaceFolder, place, String(files.length), ...programs.map(({ path }) => path)),
      input: packTar(files),
      timeoutMs,
    });
    if (!result.ok) return result;
    if (result.value.exitCode === linkExit) return { ok: false, problem: 'folder_is_link' };
    return result.value.exitCode === 0
      ? { ok: true, value: undefined }
      : { ok: false, problem: 'failed' };
  });
}

function isInside(path: string): boolean {
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Version history is not part of what a folder holds. */
const countFiles = `${findFolder}
find . -name .git -prune -o -type f -print | wc -l
find . -name .git -prune -o ! -type f ! -type d -print | wc -l
`;

// macOS would add a file with its own attributes for each file.
const packFolder = `${findFolder}
COPYFILE_DISABLE=1 tar -cf - --exclude .git .
`;

export async function readFolder(
  { run }: Run,
  machine: MachineAccess,
  folder: string,
  limits: { files: number; bytes: number },
): Promise<MachineResult<{ files: FolderFile[]; leftOut: number }>> {
  const counted = await run(machine, { ...script(countFiles, folder), timeoutMs });
  if (!counted.ok) return counted;
  if (counted.value.exitCode === noFolderExit) return { ok: false, problem: 'no_such_folder' };
  const [expected, leftOut] = new TextDecoder()
    .decode(counted.value.output)
    .trim()
    .split('\n')
    .map(Number);
  if (expected === undefined || leftOut === undefined) return { ok: false, problem: 'failed' };
  if (expected > limits.files) return { ok: false, problem: 'too_much_output' };

  const packed = await run(machine, {
    ...script(packFolder, folder),
    timeoutMs,
    // Each file adds up to 1.5 kB of its own to the archive.
    largestOutput: limits.bytes + limits.files * 2_048 + 20_000,
  });
  if (!packed.ok) return packed;
  if (packed.value.exitCode !== 0) return { ok: false, problem: 'failed' };
  if (expected === 0) return { ok: true, value: { files: [], leftOut } };
  const unpacked = unpackTar(packed.value.output, limits, isInside);
  if (!unpacked.ok) {
    return {
      ok: false,
      problem: unpacked.problem === 'too_much_output' ? 'too_much_output' : 'failed',
    };
  }
  // A connection that broke in the middle leaves an archive that looks complete.
  if (unpacked.files.length !== expected) return { ok: false, problem: 'failed' };
  return { ok: true, value: { files: unpacked.files, leftOut } };
}
