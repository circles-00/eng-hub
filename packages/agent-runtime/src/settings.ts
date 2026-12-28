import type { AgentPermissions, AgentSettings, AgentTool } from '@eng/contracts';
import type { AgentSetup, MachineAccess, MachineExecutor } from '@eng/core';
import { z } from 'zod';
import { oneLine, withoutStyle } from './clean-text';
import { parseJson } from './connection';

const readMs = 10_000;

type Mode = AgentSettings['permissions'];

const claudeModes: Readonly<Record<string, Mode>> = {
  plan: 'plan',
  manual: 'manual',
  'accept edits': 'acceptEdits',
  auto: 'auto',
  'bypass permissions': 'anything',
};
/** Each press of its key goes one further, and behind the last comes the first. */
const claudeOrder: readonly Mode[] = ['manual', 'acceptEdits', 'plan', 'anything', 'auto'];

/** Whether Claude goes on from planning, where the mode that never asks may come next. */
export function leavesPlan(from: Mode, to: Mode): boolean {
  let at = claudeOrder.indexOf(from);
  while (claudeOrder[at] !== to) {
    if (claudeOrder[at] === 'plan') return true;
    at = (at + 1) % claudeOrder.length;
  }
  return false;
}

const agyModes: Readonly<Record<string, Mode>> = {
  plan: 'plan',
  'accept-edits': 'acceptEdits',
  auto: 'auto',
};
/** What Codex calls them in its list. "Full Access" is never chosen. */
export const codexModes: Readonly<Record<Exclude<AgentPermissions, 'plan'>, string>> = {
  manual: 'Read Only',
  acceptEdits: 'Ask for approval',
  auto: 'Approve for me',
};

/** What a tool shows of its settings under its box. */
export function readShownSettings(tool: AgentTool, screen: string): AgentSettings {
  const lines = screen.split('\n').filter((line) => line.trim() !== '');
  const foot = lines.slice(-6);
  if (tool === 'claude') {
    const mode = foot
      .map((line) => /\b(plan|manual|accept edits|auto|bypass permissions)( mode)? on\b/.exec(line))
      .findLast((found) => found !== null);
    return { permissions: claudeModes[mode?.[1] ?? ''] ?? null, model: null };
  }
  if (tool === 'codex') {
    const model = foot.map((line) => /^ {2}(\S.*?) · [~/]/.exec(line)?.[1]);
    return { permissions: null, model: model.findLast((each) => each !== undefined) ?? null };
  }
  const last = foot.at(-1) ?? '';
  const [first = '', ...rest] =
    /^\? for shortcuts\s{3,}(\S.*)$/.exec(last)?.[1]?.split(' · ') ?? [];
  const mode = agyModes[first];
  const model = (mode ? rest : [first, ...rest]).join(' · ');
  return { permissions: model === '' ? null : (mode ?? 'manual'), model: model || null };
}

/** The last thing that the file of the conversation says of its model or mode. */
const script = `
tool=$1 id=$2 config=$3
case $tool in
  claude)
    case $config in /*) ;; *) config=$HOME/$config ;; esac
    for file in "$config"/projects/*/"$id.jsonl"; do
      grep -ho '"message":{"model":"claude-[^"]*"\\|<local-command-stdout>Set model to [^<]*' "$file" | tail -n 1
    done ;;
  codex)
    for file in "\${CODEX_HOME:-$HOME/.codex}"/sessions/*/*/*/*"$id.jsonl"; do
      grep '"type":"turn_context"' "$file" | tail -n 1
    done ;;
esac 2>/dev/null
exit 0
`;

const contextSchema = z.object({
  payload: z.object({
    approval_policy: z.string(),
    sandbox_policy: z.object({ type: z.string() }),
    approvals_reviewer: z.string().nullish(),
  }),
});

export async function readKeptSettings(
  { run }: Pick<MachineExecutor, 'run'>,
  machine: MachineAccess,
  { tool, conversation, claudeFolder }: AgentSetup,
): Promise<AgentSettings> {
  const nothing = { permissions: null, model: null };
  if (!conversation || tool === 'agy') return nothing;
  const read = await run(machine, {
    program: '/bin/sh',
    args: ['-c', script, 'sh', tool, conversation, claudeFolder ?? '.claude'],
    timeoutMs: readMs,
  });
  if (!read.ok) return nothing;
  return readKept(tool, new TextDecoder().decode(read.value.output).trim());
}

export function readKept(tool: AgentTool, line: string): AgentSettings {
  if (tool === 'claude') {
    const [, id, name] =
      /^"message":\{"model":"([^"]*)"|^<local-command-stdout>Set model to (.*?)( and saved| for this session|$)/.exec(
        withoutStyle(line.replaceAll('\\u001b', '\u001b')),
      ) ?? [];
    return { permissions: null, model: id ?? (name ? oneLine(name.replaceAll('`', '')) : null) };
  }
  const context = contextSchema.safeParse(parseJson(line)).data?.payload;
  if (!context) return { permissions: null, model: null };
  const { approval_policy: asks, sandbox_policy: sandbox, approvals_reviewer: reviewer } = context;
  const permissions =
    sandbox.type === 'danger-full-access'
      ? 'anything'
      : asks === 'never' || reviewer === 'auto_review'
        ? 'auto'
        : sandbox.type === 'read-only'
          ? 'manual'
          : sandbox.type === 'workspace-write'
            ? 'acceptEdits'
            : null;
  return { permissions, model: null };
}
