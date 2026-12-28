import type { AgentCommand } from '@eng/contracts';
import type { AgentSetup, MachineAccess, MachineExecutor } from '@eng/core';
import { z } from 'zod';
import { oneLine } from './clean-text';
import { openTool } from './conversation/tool-process';

const readMs = 15_000;
const recordStart = '\u001e';

/**
 * Prints the start of every command and skill that Claude finds: those of the user, of the folder
 * and the ones above it, and of the plugins that are switched on.
 */
const claudeScript = `
case $1 in /*) config=$1 ;; *) config=$HOME/$1 ;; esac
folder=$2 library=$3
show() { printf '\\036%s\\t%s\\n' "$1" "$2"; head -c 4000 "$3"; }
look() {
  find -L "$2/commands" -name '*.md' -type f 2>/dev/null | while IFS= read -r file; do
    name=\${file#"$2/commands/"}
    show "$1" "$3$(printf '%s' "\${name%.md}" | tr / :)" "$file"
  done
  # Those of the user's account on claude.ai are one level deeper.
  for file in "$2"/skills/*/SKILL.md "$2"/skills/synced/*/*/SKILL.md; do
    [ -f "$file" ] || continue
    name=\${file%/SKILL.md}
    show "$1" "$3\${name##*/}" "$file"
  done
}
look user "$config" ''
at=$folder
while [ "$at" != / ] && [ "$at" != "$HOME" ] && [ -n "$at" ]; do
  look project "$at/.claude" ''
  [ -e "$at/.git" ] && break
  at=$(dirname "$at")
done
sed -n 's/.*"installPath": *"\\([^"]*\\)".*/\\1/p' "$config/plugins/installed_plugins.json" 2>/dev/null |
while IFS= read -r place; do
  plugin=$(dirname "$place")
  name=\${plugin##*/}
  market=$(basename "$(dirname "$plugin")")
  grep -q "\\"$name@$market\\": *true" "$config/settings.json" 2>/dev/null && look user "$place" "$name:"
done
if [ -n "$library" ]; then
  name=$(sed -n 's/.*"name": *"\\([^"]*\\)".*/\\1/p' "$HOME/$library/.claude-plugin/plugin.json" 2>/dev/null | head -n 1)
  [ -n "$name" ] && look user "$HOME/$library" "$name:"
fi
exit 0
`;

const codexSkillsSchema = z.object({
  data: z.array(
    z.object({
      skills: z.array(
        z.object({
          name: z.string(),
          description: z.string(),
          scope: z.string(),
          enabled: z.boolean(),
        }),
      ),
    }),
  ),
});

const agyCommandsSchema = z.object({
  sessionUpdate: z.literal('available_commands_update'),
  availableCommands: z.array(z.object({ name: z.string(), description: z.string() })),
});

/** Undefined when the machine or the tool does not tell. */
export async function readCommands(
  machines: Pick<MachineExecutor, 'run' | 'stream'>,
  machine: MachineAccess,
  { tool, folder, claudeFolder, library, conversation }: AgentSetup,
): Promise<AgentCommand[] | undefined> {
  if (tool === 'claude') {
    const read = await machines.run(machine, {
      program: '/bin/sh',
      args: ['-c', claudeScript, 'sh', claudeFolder ?? '.claude', folder, library ?? ''],
      timeoutMs: readMs,
    });
    return read.ok ? readClaudeCommands(new TextDecoder().decode(read.value.output)) : undefined;
  }
  // `agy` tells them only with a conversation.
  if (tool === 'agy' && !conversation) return [];
  const updates: unknown[] = [];
  const words = tool === 'codex' ? ['codex', 'app-server'] : ['agy', 'acp'];
  const opened = await openTool(machines, machine, folder, words, (update) => updates.push(update));
  if (!opened.ok) return undefined;
  const { ask, tell, stop } = opened.value;
  try {
    if (tool === 'codex') {
      const clientInfo = { name: 'eng-system', version: '1.0.0' };
      const greeted = await ask('initialize', { clientInfo });
      if (!greeted.ok) return undefined;
      void tell('initialized');
      const listed = await ask('skills/list', { cwds: [folder] });
      const found = listed.ok ? codexSkillsSchema.safeParse(listed.result).data : undefined;
      return found?.data.flatMap(({ skills }) =>
        skills
          .filter(({ enabled }) => enabled)
          .map(({ name, description, scope }) => ({
            command: `$${name}`,
            does: oneLine(description),
            from: scope === 'repo' ? 'project' : scope === 'system' ? 'tool' : 'user',
          })),
      );
    }
    await ask('initialize', { protocolVersion: 1, clientCapabilities: {} });
    await ask('session/load', { sessionId: conversation, cwd: folder, mcpServers: [] });
    // It tells them right behind its answer.
    const giveUpAt = performance.now() + 2_000;
    while (performance.now() < giveUpAt) {
      const told = updates.map((update) => agyCommandsSchema.safeParse(update).data).find(Boolean);
      if (told) {
        return told.availableCommands.map(({ name, description }) => ({
          command: `/${name}`,
          does: oneLine(description),
          from: 'user',
        }));
      }
      await Bun.sleep(50);
    }
    return undefined;
  } finally {
    stop();
  }
}

export function readClaudeCommands(printed: string): AgentCommand[] {
  const found = new Map<string, AgentCommand>();
  for (const record of printed.split(recordStart).slice(1)) {
    const [head = '', ...lines] = record.split('\n');
    const [from, name = ''] = head.split('\t');
    const text = lines.join('\n');
    const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
    if (/^user-invocable:\s*false/m.test(front)) continue;
    const described = /^description:[ \t]*(?:[>|][-+]?[ \t]*)?((?:.*)(?:\n[ \t]+.*)*)/m.exec(front);
    const body = text.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/^[#\s]+/, '');
    const does = oneLine((described?.[1] ?? '').trim().replace(/^(["'])([\s\S]*)\1$/, '$2'));
    const command = `/${name}`;
    // The user's own wins over one of the project with the same name.
    if (!name || found.has(command)) continue;
    found.set(command, {
      command,
      does: does || oneLine(body.split('\n')[0] ?? ''),
      from: from === 'project' ? 'project' : 'user',
    });
  }
  return [...found.values()];
}
