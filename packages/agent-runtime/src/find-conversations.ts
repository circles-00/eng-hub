import type { AgentTool } from '@eng/contracts';
import type { MachineAccess, MachineExecutor, SeenAgent } from '@eng/core';
import { z } from 'zod';
import { parseJson } from './connection';

const findMs = 8_000;

/**
 * Each tool keeps a file for the conversation that a process has open: Claude names it after the
 * process, and the others hold a lock on it. Prints Claude's file, or each lock with the second
 * in which it was opened.
 */
const script = `
files() {
  if [ -d "/proc/$1/fd" ]; then
    for file in "/proc/$1/fd"/*; do readlink "$file"; done 2>/dev/null
  else
    lsof -p "$1" -Fn 2>/dev/null | sed -n 's/^n//p'
  fi
}
locks() {
  files "$1" | grep "/$2/[0-9a-f-]*\\.lock$" | while read -r lock; do
    id=\${lock##*/}
    opened=$(stat -c %Y "$lock" 2>/dev/null || stat -f %m "$lock" 2>/dev/null)
    printf '%s %s,' "\${id%.lock}" "$opened"
  done
}
while [ $# -gt 0 ]; do
  tool=$1 pid=$2 open= config=
  shift 2
  case $tool in
    claude)
      config=$(tr '\\0' '\\n' <"/proc/$pid/environ" 2>/dev/null | sed -n 's/^CLAUDE_CONFIG_DIR=//p')
      open=$(tr -d '\\n' <"\${config:-$HOME/.claude}/sessions/$pid.json" 2>/dev/null) ;;
    codex) open=$(locks "$pid" thread-writer-locks) ;;
    agy) open=$(locks "$pid" presence) ;;
  esac
  printf '%s\\t%s\\t%s\\n' "$pid" "$config" "$open"
done
`;

/** By process. One that has none yet, or that can't be told, is not in it. */
export async function findConversations(
  { run }: Pick<MachineExecutor, 'run'>,
  machine: MachineAccess,
  processes: readonly { tool: AgentTool; pid: number }[],
): Promise<Map<number, NonNullable<SeenAgent['conversation']>>> {
  const found = new Map<number, NonNullable<SeenAgent['conversation']>>();
  const looked = await run(machine, {
    program: '/bin/sh',
    args: ['-c', script, 'sh', ...processes.flatMap(({ tool, pid }) => [tool, String(pid)])],
    timeoutMs: findMs,
  });
  if (!looked.ok) return found;
  for (const line of new TextDecoder().decode(looked.value.output).split('\n')) {
    const [pid, claudeFolder, open = ''] = line.split('\t');
    const id = open.startsWith('{')
      ? sessionSchema.safeParse(parseJson(open)).data?.sessionId
      : lastOpened(open);
    if (id) found.set(Number(pid), { id, claudeFolder: claudeFolder || null });
  }
  return found;
}

const sessionSchema = z.object({ sessionId: z.uuid() });

/**
 * Codex keeps the lock of the one before for about a minute after `/clear`. It can also open a
 * second one for itself together with the first.
 */
function lastOpened(locks: string): string | undefined {
  const all = locks
    .split(',')
    .filter(Boolean)
    .map((lock) => {
      const [id = '', opened] = lock.split(' ');
      return { id, opened: Number(opened) };
    });
  const newest = Math.max(...all.map(({ opened }) => opened));
  return all
    .filter(({ opened }) => opened >= newest - 1)
    .map(({ id }) => id)
    .toSorted()[0];
}
