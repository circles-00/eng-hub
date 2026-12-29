import type { GitResult, MachineAccess, MachineExecutor } from '@eng/core';
import { script } from './shell';

export const networkMs = 120_000;
const readMs = 60_000;

/** Git asks nobody, and leaves the index alone that others may be writing. */
export const start = `
export GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0
case "$1" in
  "~") target_folder=$HOME ;;
  "~/"*) target_folder=$HOME/\${1#"~/"} ;;
  *) target_folder=$1 ;;
esac
cd -- "$target_folder" 2>/dev/null || { echo "The folder $1 does not exist." >&2; exit 1; }
shift
`;

/**
 * A folder that lost its `.git` file is part of whatever repository is around it, and git then
 * works on that one. So nothing is asked or changed in a worktree before this says yes.
 */
export const ownWorktree = `
is_worktree() {
  [ -d "$1" ] || return 1
  top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) && [ "$top" -ef "$1" ]
}
need_worktree() {
  is_worktree "$1" && return
  echo "The folder $1 is no worktree any more. Run “git worktree repair” in your checkout." >&2
  exit 1
}
`;

export function createGit({ run }: Pick<MachineExecutor, 'run'>) {
  async function read(
    machine: MachineAccess,
    text: string,
    parameters: string[],
    options: { timeoutMs?: number; largestOutput?: number } = {},
  ): Promise<GitResult<string>> {
    const limits = { timeoutMs: readMs, ...options };
    const result = await run(machine, { ...script(text, ...parameters), ...limits });
    if (!result.ok) return { ok: false, problem: { kind: 'machine', problem: result.problem } };
    const { exitCode, output, errors } = result.value;
    if (exitCode === 0) return { ok: true, value: new TextDecoder().decode(output) };
    const message = errors.trim().split('\n').slice(-5).join('\n');
    return { ok: false, problem: { kind: 'git', message: message || 'Git did not say why.' } };
  }

  return {
    read,
    git: (
      machine: MachineAccess,
      folder: string,
      args: string[],
      options?: { largestOutput: number },
    ) => read(machine, `${start}exec git "$@"`, [folder, ...args], options),
  };
}

export const partsOf = (text: string) => text.split('\0').filter(Boolean);
