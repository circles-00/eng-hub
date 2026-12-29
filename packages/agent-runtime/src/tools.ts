import { type AgentPermissions, type AgentTool, withoutKeys } from '@eng/contracts';
import type { AgentLaunch } from '@eng/core';
import { localOnly } from './local-only';

export const programs: Record<AgentTool, string> = {
  claude: 'claude',
  codex: 'codex',
  agy: 'agy',
};

/** What each tool calls itself when it tells how it is. */
export const toolNames: Readonly<Record<string, AgentTool>> = {
  'claude-code': 'claude',
  codex: 'codex',
  antigravity: 'agy',
};

/** What was found on a machine for an agent that is about to start. Full paths. */
export interface Prepared {
  program: string;
  path: string;
  home: string;
  resolvedFolder: string;
  xdgRuntimeDir: string | null;
  dbusAddress: string | null;
  hasConversation: boolean;
  library: string;
  /** What only this agent has: `rules.md` with all its rules, and `AGENTS.md` with its own one. */
  ownFolder: string;
  emptyMcp: string;
  claudeFolder: string | null;
  /** The rules, and which skills there are, in words. */
  instructions: string;
  codexServers: string;
  /** How the tool finds the hub's own MCP server, in a file that only this agent has. */
  hubTools: { name: string; file: string } | null;
}

/** Codex asks before a command that leaves its sandbox. None of these can be left without asking. */
const codexModes: Record<
  Exclude<AgentPermissions, 'plan'>,
  { asks: string; sandbox: string; reviewer?: string }
> = {
  // Otherwise Codex answers most of its questions itself.
  manual: { asks: 'on-request', sandbox: 'read-only', reviewer: 'user' },
  acceptEdits: { asks: 'on-request', sandbox: 'workspace-write', reviewer: 'user' },
  auto: { asks: 'never', sandbox: 'workspace-write' },
};

/** The words that start a tool, with what the workspace and the user allow it and nothing else. */
export const argumentsOf: Record<
  AgentTool,
  (launch: AgentLaunch, prepared: Prepared, trusted: string) => string[]
> = {
  claude(
    { conversation, permissions, prompt, model, staysLocal, standingRule },
    { library, ownFolder, emptyMcp, hubTools, hasConversation },
  ) {
    const settings = {
      permissions: {
        // Asking can't be switched off from inside the terminal either.
        disableBypassPermissionsMode: 'disable',
        // Skills have files of their own. With `--add-dir`, Claude first asks whether to trust the
        // folder, and every agent would wait there instead of starting.
        allow: [`Read(/${library}/**)`, ...(hubTools ? [`mcp__${hubTools.name}`] : [])],
        ...(staysLocal && { deny: localOnly.claude }),
      },
      ...(staysLocal && { hooks: localOnly.claudeHooks }),
    };
    return [
      ...['--permission-mode', permissions],
      ...(model ? ['--model', model] : []),
      ...['--settings', JSON.stringify(settings)],
      // SY-10: no MCP server but the hub's, so an agent can't write to GitHub, GitLab or Jira
      // unconfirmed.
      ...['--strict-mcp-config', '--mcp-config', hubTools?.file ?? emptyMcp],
      ...['--plugin-dir', library],
      ...['--append-system-prompt-file', `${standingRule ? ownFolder : library}/rules.md`],
      ...(hasConversation
        ? ['--resume', conversation ?? '']
        : ['--session-id', conversation ?? '', '--', withoutKeys(prompt)]),
    ];
  },

  codex(launch, { library, instructions, codexServers }, trusted) {
    const { conversation, permissions, prompt, model, standingRule } = launch;
    const { asks, sandbox, reviewer } = codexModes[permissions === 'plan' ? 'manual' : permissions];
    const synced =
      instructions &&
      `${instructions}\n\nThese instructions are from the file ${library}/AGENTS.md. Files that they name are relative to its folder.`;
    const given = [synced, standingRule].filter(Boolean).join('\n\n');
    return [
      ...(conversation ? ['resume'] : []),
      // Otherwise its commands run in a service of its own, outside of this session.
      '--no-daemon',
      // An Enter on its update screen would update it.
      ...['-c', 'check_for_update_on_startup=false'],
      ...['-c', trusted],
      ...['-c', `mcp_servers=${codexServers}`, '--disable', 'apps', '--disable', 'plugins'],
      ...['-c', 'sandbox_workspace_write.network_access=false'],
      ...(given ? ['-c', `developer_instructions=${JSON.stringify(given)}`] : []),
      ...['-a', asks, '-s', sandbox],
      ...(reviewer ? ['-c', `approvals_reviewer="${reviewer}"`] : []),
      ...(model ? ['-m', model] : []),
      '--',
      conversation ?? withoutKeys(prompt),
    ];
  },

  agy(
    { conversation, permissions, prompt, model, folder, staysLocal, standingRule },
    { library, ownFolder },
  ) {
    // It reads the `AGENTS.md` of every folder that it is given.
    const given = standingRule ? [ownFolder, library] : [library];
    const settings = {
      trustedWorkspaces: [folder, ...given],
      // Without this it comes up in the mode that decides by itself.
      agentMode: { plan: 'plan', manual: '', acceptEdits: 'accept-edits', auto: 'auto' }[
        permissions
      ],
      permissions: {
        // It finds servers in more places than can be listed, so a list of names would miss some.
        deny: [
          'mcp(*)',
          ...given.map((each) => `write_file(${each})`),
          ...(staysLocal ? localOnly.agy : []),
        ],
      },
    };
    return [
      ...['--settings', JSON.stringify(settings)],
      ...given.flatMap((each) => ['--add-dir', each]),
      ...(model ? ['--model', model] : []),
      ...(conversation
        ? ['--conversation', conversation]
        : ['--prompt-interactive', withoutKeys(prompt)]),
    ];
  },
};
