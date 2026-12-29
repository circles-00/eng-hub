import { type ConversationItem, detailIdPattern, type SessionTelemetry } from '@eng/contracts';
import type {
  AgentProblem,
  AgentResult,
  ConversationPlace,
  MachineAccess,
  MachineExecutor,
} from '@eng/core';
import { withoutStyle } from '../clean-text';
import { parseJson } from '../connection';
import { claudeReader } from './claude';

const readMs = 15_000;
const maxOutputBytes = 65_536;
const notFoundExit = 94;

type Machines = Pick<MachineExecutor, 'run'>;

const readConversationScript = `
case $1 in /*) config=$1 ;; *) config=$HOME/$1 ;; esac
for file in "$config"/projects/*/"$2.jsonl"; do
  [ -f "$file" ] || continue
  cat "$file"
  exit 0
done
exit ${notFoundExit}
`;

const readTailScript = `
file=$1
[ -f "$file" ] || exit ${notFoundExit}
size=$(wc -c <"$file" 2>/dev/null | tr -d ' ')
printf '%s\\n' "$size"
tail -c ${maxOutputBytes} "$file" 2>/dev/null
`;

/**
 * Stops processes (other than this shell and the main Claude process) that hold the background
 * shell's output file open. Works on Linux (/proc) and macOS (lsof).
 */
const stopByFileScript = `
target=$1
[ -e "$target" ] || exit 0
pids=""
if [ -d /proc ]; then
  for fd in /proc/[0-9]*/fd/*; do
    link=$(readlink "$fd" 2>/dev/null) || continue
    [ "$link" = "$target" ] || continue
    pid=\${fd#/proc/}
    pid=\${pid%%/*}
    [ "$pid" = "$$" ] && continue
    comm=$(cat "/proc/$pid/comm" 2>/dev/null)
    case $comm in claude) continue ;; esac
    pids="$pids $pid"
  done
elif command -v lsof >/dev/null 2>&1; then
  for pid in $(lsof -t -- "$target" 2>/dev/null); do
    [ "$pid" = "$$" ] && continue
    comm=$(ps -o comm= -p "$pid" 2>/dev/null)
    case $comm in *claude*) continue ;; esac
    pids="$pids $pid"
  done
fi
for pid in $pids; do
  kill -TERM -- "$pid" 2>/dev/null || true
done
exit 0
`;

const readSubagentScript = `
case $1 in /*) config=$1 ;; *) config=$HOME/$1 ;; esac
session=$2
sub=$3
for file in "$config"/projects/*/"$session"/subagents/"agent-$sub.jsonl" "$config"/projects/*/"agent-$sub.jsonl"; do
  [ -f "$file" ] || continue
  cat "$file"
  exit 0
done
exit ${notFoundExit}
`;

async function loadClaudeReader(
  machines: Machines,
  machine: MachineAccess,
  place: ConversationPlace,
): Promise<AgentResult<ReturnType<typeof claudeReader>>> {
  const read = await machines.run(machine, {
    program: '/bin/sh',
    args: ['-c', readConversationScript, 'sh', place.claudeFolder ?? '.claude', place.id],
    timeoutMs: readMs,
  });
  if (!read.ok) return failed({ kind: 'machine', problem: read.problem });
  if (read.value.exitCode === notFoundExit) return failed({ kind: 'not_found' });
  if (read.value.exitCode !== 0) return failed({ kind: 'machine', problem: 'failed' });
  const reader = claudeReader(place.folder);
  for (const line of new TextDecoder().decode(read.value.output).split('\n')) {
    if (line.trim()) reader.read(parseJson(line));
  }
  return { ok: true, value: reader };
}

/** Reads live or recent output of one background shell in this conversation. */
export async function readShellOutput(
  machines: Machines,
  machine: MachineAccess,
  place: ConversationPlace,
  shellId: string,
): Promise<AgentResult<{ output: string; cut: boolean }>> {
  if (!detailIdPattern.test(shellId)) return failed({ kind: 'not_found' });
  if (place.tool !== 'claude') return failed({ kind: 'not_found' });
  const loaded = await loadClaudeReader(machines, machine, place);
  if (!loaded.ok) return loaded;
  const reader = loaded.value;
  const outputFile = reader.shellFile(shellId);
  const shell = reader.details().shells.find((each) => each.id === shellId);
  if (!outputFile) {
    return shell
      ? { ok: true, value: { output: shell.output ?? '', cut: false } }
      : failed({ kind: 'not_found' });
  }
  const read = await machines.run(machine, {
    program: '/bin/sh',
    args: ['-c', readTailScript, 'sh', outputFile],
    timeoutMs: readMs,
  });
  if (!read.ok) return failed({ kind: 'machine', problem: read.problem });
  if (read.value.exitCode === notFoundExit) {
    return { ok: true, value: { output: shell?.output ?? '', cut: false } };
  }
  if (read.value.exitCode !== 0) return failed({ kind: 'machine', problem: 'failed' });
  const text = new TextDecoder().decode(read.value.output);
  const newline = text.indexOf('\n');
  const size = newline >= 0 ? Number(text.slice(0, newline)) : 0;
  const body = newline >= 0 ? text.slice(newline + 1) : text;
  return {
    ok: true,
    value: {
      output: withoutStyle(body),
      cut: Number.isFinite(size) && size > maxOutputBytes,
    },
  };
}

/** Stops a running background shell in this conversation. */
export async function stopBackgroundShell(
  machines: Machines,
  machine: MachineAccess,
  place: ConversationPlace,
  shellId: string,
): Promise<AgentResult<void>> {
  if (!detailIdPattern.test(shellId)) return failed({ kind: 'not_found' });
  if (place.tool !== 'claude') return failed({ kind: 'cannot_stop' });
  const loaded = await loadClaudeReader(machines, machine, place);
  if (!loaded.ok) return loaded;
  const reader = loaded.value;
  const outputFile = reader.shellFile(shellId);
  if (!outputFile) {
    const exists = reader.details().shells.some((each) => each.id === shellId);
    return failed({ kind: exists ? 'cannot_stop' : 'not_found' });
  }
  const stopped = await machines.run(machine, {
    program: '/bin/sh',
    args: ['-c', stopByFileScript, 'sh', outputFile],
    timeoutMs: readMs,
  });
  if (!stopped.ok) return failed({ kind: 'machine', problem: stopped.problem });
  return stopped.value.exitCode === 0
    ? { ok: true, value: undefined }
    : failed({ kind: 'machine', problem: 'failed' });
}

/** Reads a subagent's own conversation transcript from beside this conversation. */
export async function readSubagentConversation(
  machines: Machines,
  machine: MachineAccess,
  place: ConversationPlace,
  subagentId: string,
): Promise<AgentResult<{ items: ConversationItem[]; telemetry: SessionTelemetry | null }>> {
  if (!detailIdPattern.test(subagentId)) return failed({ kind: 'not_found' });
  if (place.tool !== 'claude') return failed({ kind: 'not_found' });
  const loaded = await loadClaudeReader(machines, machine, place);
  if (!loaded.ok) return loaded;
  const transcriptId = loaded.value.subagentTranscriptId(subagentId);
  if (!transcriptId || !detailIdPattern.test(transcriptId)) {
    return failed({ kind: 'not_found' });
  }
  const read = await machines.run(machine, {
    program: '/bin/sh',
    args: ['-c', readSubagentScript, 'sh', place.claudeFolder ?? '.claude', place.id, transcriptId],
    timeoutMs: readMs,
  });
  if (!read.ok) return failed({ kind: 'machine', problem: read.problem });
  if (read.value.exitCode === notFoundExit) return failed({ kind: 'not_found' });
  if (read.value.exitCode !== 0) return failed({ kind: 'machine', problem: 'failed' });
  const subReader = claudeReader(place.folder);
  for (const line of new TextDecoder().decode(read.value.output).split('\n')) {
    if (line.trim()) subReader.read(parseJson(line));
  }
  return {
    ok: true,
    value: {
      items: subReader.items(),
      telemetry: subReader.details().telemetry,
    },
  };
}

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
