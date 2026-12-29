import type { AgentResult, MachineAccess, MachineExecutor } from '@eng/core';
import { oneLine } from './clean-text';

const listMs = 15_000;
const isShell = (program: string) =>
  /^-?((ba|z|da|fi|k|mk|tc|c|xon|pw)?sh|nu|elvish)$/.test(program);

interface Shell {
  pid: number | null;
  foreground?:
    | { name?: string | null | undefined; pid?: number | null | undefined }
    | null
    | undefined;
}

/** The program that a shell waits for. The shell itself may have become another program. */
export function runningNow({ pid, foreground }: Shell): string | null {
  const { name } = foreground ?? {};
  return name && (foreground?.pid !== pid || !isShell(name)) ? oneLine(name) : null;
}

/** Also what runs in the background of a shell, which only the machine's processes show. */
export async function runningIn(
  { run }: Pick<MachineExecutor, 'run'>,
  machine: MachineAccess,
  shells: readonly { id: string; pid: number }[],
): Promise<AgentResult<Map<string, string[]>>> {
  if (shells.length === 0) return { ok: true, value: new Map() };
  const listed = await run(machine, {
    program: 'ps',
    args: ['-A', '-o', 'pid=,ppid=,comm='],
    timeoutMs: listMs,
  });
  if (!listed.ok || listed.value.exitCode !== 0) {
    const problem = listed.ok ? 'failed' : listed.problem;
    return { ok: false, problem: { kind: 'machine', problem } };
  }
  const processes = readProcesses(new TextDecoder().decode(listed.value.output));
  const running = shells.map(({ id, pid }) => [id, programsUnder(processes, pid)] as const);
  return { ok: true, value: new Map(running.filter(([, programs]) => programs.length > 0)) };
}

interface Process {
  pid: number;
  parent: number;
  name: string;
}

function readProcesses(output: string): Process[] {
  return output.split('\n').flatMap((line) => {
    const [, pid, parent, path = ''] = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line) ?? [];
    // A Mac gives the full path.
    return pid
      ? [{ pid: Number(pid), parent: Number(parent), name: oneLine(path.replace(/^.*\//, '')) }]
      : [];
  });
}

export function programsUnder(processes: readonly Process[], pid: number): string[] {
  const under = new Set([pid]);
  const names = processes.filter((each) => each.pid === pid && !isShell(each.name));
  // A process can have a lower number than its parent, so one pass may not find all.
  for (let count = 0; count !== under.size; ) {
    count = under.size;
    for (const each of processes) {
      if (under.has(each.pid) || !under.has(each.parent)) continue;
      under.add(each.pid);
      names.push(each);
    }
  }
  return [...new Set(names.map(({ name }) => name))];
}
