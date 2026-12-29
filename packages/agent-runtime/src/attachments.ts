import type { AgentProblem, AgentResult, MachineAccess, MachineExecutor } from '@eng/core';

const writeMs = 75_000;
const readMs = 30_000;
/** In bytes, with room for a number behind it. */
const longestName = 200;
const exits = { missing: 94, tooLarge: 95 };

type Machines = Pick<MachineExecutor, 'run'>;

/**
 * Whether no link is on the way to the folder in `$1`, from the home folder. Only where nothing is
 * removed may the user's own `~/.local/share` be somewhere else.
 */
const ownFolder = `
real() { cd -- "$1" 2>/dev/null && pwd -P; }
is_own() { [ "$(real "$HOME/$1")" = "$(real "$HOME")/$1" ]; }
is_inside() { [ "$(real "$HOME/$1")" = "$(real "$HOME/.local/share")/\${1#.local/share/}" ]; }
`;

/**
 * Never replaces a file, and leaves no half of one. Nothing tells when a session that was started
 * elsewhere is over, so files of those go once none was added for 30 days.
 */
const writeScript = `${ownFolder}
folder=$1 name=$2 size=$3
umask 077
mkdir -p -- "$HOME/$folder" && is_inside "$folder" && cd -- "$HOME/$folder" || exit 1
touch .
! is_own "$folder" || find .. -mindepth 1 -maxdepth 1 -type d -name 'outside.*' -mtime +30 -exec rm -rf {} +
case $name in *?.*) stem=\${name%.*} end=.\${name##*.} ;; *) stem=$name end= ;; esac
file=$name number=1
while [ -e "$file" ] || [ -L "$file" ]; do number=$((number + 1)) file=$stem-$number$end; done
set -C
cat >"$file" && [ "$(wc -c <"$file")" -eq "$size" ] || { rm -f -- "$file"; exit 1; }
printf '%s' "$HOME/$folder/$file"
`;

const readScript = `${ownFolder}
file=$HOME/$1/$2
is_inside "$1" && [ -f "$file" ] && [ ! -L "$file" ] || exit ${exits.missing}
[ "$(wc -c <"$file")" -le "$3" ] || exit ${exits.tooLarge}
exec cat -- "$file"
`;

const removeScript = `${ownFolder}
is_own "$1" || exit 0
rm -rf -- "\${HOME:?}/$1"
`;

/** Returns its full path. */
export async function writeAttachment(
  { run }: Machines,
  machine: MachineAccess,
  folder: string,
  file: { name: string; content: Uint8Array },
): Promise<AgentResult<string>> {
  const { name, content } = file;
  const written = await run(machine, {
    ...toScript(writeScript, folder, fileName(name), `${content.length}`),
    input: new Uint8Array(content),
    timeoutMs: writeMs,
  });
  if (!written.ok) return failed({ kind: 'machine', problem: written.problem });
  if (written.value.exitCode !== 0) return failed({ kind: 'machine', problem: 'failed' });
  return { ok: true, value: new TextDecoder().decode(written.value.output) };
}

export async function readAttachment(
  { run }: Machines,
  machine: MachineAccess,
  folder: string,
  { name, largest }: { name: string; largest: number },
): Promise<AgentResult<Uint8Array<ArrayBuffer>>> {
  // Only a name that a file can have got here, so none that leads elsewhere.
  if (!givenName.test(name)) return failed({ kind: 'not_found' });
  const read = await run(machine, {
    ...toScript(readScript, folder, name, `${largest}`),
    timeoutMs: readMs,
    largestOutput: largest,
  });
  if (!read.ok) return failed({ kind: 'machine', problem: read.problem });
  const { exitCode, output } = read.value;
  if (exitCode === exits.missing || exitCode === exits.tooLarge) {
    return failed({ kind: 'not_found' });
  }
  return exitCode === 0
    ? { ok: true, value: output }
    : failed({ kind: 'machine', problem: 'failed' });
}

export async function removeAttachments(
  { run }: Machines,
  machine: MachineAccess,
  folder: string,
): Promise<AgentResult<void>> {
  const removed = await run(machine, { ...toScript(removeScript, folder), timeoutMs: readMs });
  if (!removed.ok) return failed({ kind: 'machine', problem: removed.problem });
  return removed.value.exitCode === 0
    ? { ok: true, value: undefined }
    : failed({ kind: 'machine', problem: 'failed' });
}

const toScript = (script: string, ...words: string[]) => ({
  program: '/bin/sh',
  args: ['-c', script, 'sh', ...words],
});

/** Of a path, and without what a folder or a prompt could take for something else. */
function fileName(given: string): string {
  const name = given.replace(/^.*[\\/]/, '').replaceAll(/[^\p{L}\p{N}._-]+/gu, '-');
  // A file system counts bytes. The end stays, as it says what the file is.
  const letters = [...name].slice(-100);
  while (Buffer.byteLength(letters.join('')) > longestName) letters.shift();
  return letters.join('').replace(/^[.-]+/, '') || 'file';
}

/** What `fileName` and a number behind it can come to. */
const givenName = /^[\p{L}\p{N}_][\p{L}\p{N}._-]{0,149}$/u;

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
