import type { Command } from '@eng/core';
import { reviewOutputJsonSchema } from './schema';

const readOnlyTools = 'Read,Grep,Glob';
const emptyMcpConfig = '{"mcpServers":{}}';

export interface ClaudeCommandOptions {
  program: string;
  worktreeDir: string;
  pluginDir: string;
  claudeConfigDir: string | undefined;
  rulesText: string;
}

function baseArgs({ pluginDir, rulesText }: Pick<ClaudeCommandOptions, 'pluginDir' | 'rulesText'>) {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--tools',
    readOnlyTools,
    '--allowedTools',
    readOnlyTools,
    '--permission-mode',
    'dontAsk',
    '--permission-prompts',
    'none',
    '--strict-mcp-config',
    '--mcp-config',
    emptyMcpConfig,
    '--no-chrome',
    '--plugin-dir',
    pluginDir,
  ];
  if (rulesText.trim() !== '') {
    args.push('--append-system-prompt', rulesText);
  }
  return args;
}

function envFor(claudeConfigDir: string | undefined): Record<string, string> {
  return claudeConfigDir ? { CLAUDE_CONFIG_DIR: claudeConfigDir } : {};
}

/** Command for a structured, read-only AI code review. Prompt is written to stdin. */
export function buildReviewCommand(options: ClaudeCommandOptions): Command {
  return {
    program: options.program,
    folder: options.worktreeDir,
    env: envFor(options.claudeConfigDir),
    args: [...baseArgs(options), '--json-schema', JSON.stringify(reviewOutputJsonSchema)],
  };
}

/** Command for a read-only follow-up forked from the review session. Prompt is written to stdin. */
export function buildFollowUpCommand(
  options: ClaudeCommandOptions & { sessionId: string },
): Command {
  return {
    program: options.program,
    folder: options.worktreeDir,
    env: envFor(options.claudeConfigDir),
    args: [
      ...baseArgs(options),
      '--resume',
      options.sessionId,
      '--fork-session',
      '--include-partial-messages',
    ],
  };
}
