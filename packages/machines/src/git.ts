import type { GitResult, MachineAccess, MachineExecutor } from '@eng/core';
import { script } from './shell';

export const networkMs = 120_000;
const readMs = 60_000;

/** Git asks nobody, and leaves the index alone that others may be writing. */
export const start = `
export GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0
cd -- "$1" 2>/dev/null || { echo "The folder $1 does not exist." >&2; exit 1; }
shift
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
