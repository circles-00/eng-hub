import type { AgentTool } from '@eng/contracts';
import type { MachineAccess, MachineExecutor, SeenAgent } from '@eng/core';

const findMs = 8_000;

/**
 * Each tool keeps a file for the conversation that a process has open: Claude names it after the
 * process, and the others hold a lock on it.
 */
const script = `
files() {
  if [ -d "/proc/$1/fd" ]; then
    for file in "/proc/$1/fd"/*; do readlink "$file"; done 2>/dev/null
  else
    lsof -p "$1" -Fn 2>/dev/null | sed -n 's/^n//p'
  fi
}
while [ $# -gt 0 ]; do
  tool=$1 pid=$2 id= config=
  shift 2
  case $tool in
    claude)
      config=$(tr '\\0' '\\n' <"/proc/$pid/environ" 2>/dev/null | sed -n 's/^CLAUDE_CONFIG_DIR=//p')
      id=$(sed -n 's/.*"sessionId" *: *"\\([0-9a-f-]*\\)".*/\\1/p' "\${config:-$HOME/.claude}/sessions/$pid.json" 2>/dev/null) ;;
    codex) id=$(files "$pid" | sed -n 's|.*/thread-writer-locks/\\([0-9a-f-]*\\)\\.lock$|\\1|p' | sort | head -n 1) ;;
    agy) id=$(files "$pid" | sed -n 's|.*/presence/\\([0-9a-f-]*\\)\\.lock$|\\1|p' | sort | head -n 1) ;;
  esac
  printf '%s\\t%s\\t%s\\n' "$pid" "$id" "$config"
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
    const [pid, id, claudeFolder] = line.split('\t');
    if (id) found.set(Number(pid), { id, claudeFolder: claudeFolder || null });
  }
  return found;
}
