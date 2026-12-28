import type { ReviewModel } from '@eng/contracts';
import { type BoxedTool, describeRead, isFields, textOf } from '../tool';

/** The agent below has no other tools. If it ever gets some, these are refused by their kind. */
const permissions = {
  allow: ['mcp(code/*)'],
  deny: [
    ...['command(*)', 'write_file(*)', 'read_file(*)'],
    ...['read_url(*)', 'execute_url(*)', 'download_url(*)'],
  ],
};

export const agy: BoxedTool = {
  tool: 'agy',
  program: 'agy',
  boxed: true,
  signInFile: '.gemini/antigravity-cli/antigravity-oauth-token-unified',
  packageFile: null,
  oldestVersion: '1.6.4',
  // It loads the descriptions of these only when it is asked to.
  readers:
    'the tools of the MCP server "code", which are called with call_mcp_tool: read_file {path, start, end}, search_files {pattern, path, glob, ignoreCase} and list_files {path, glob}',
  failures: {
    signedOut:
      /not (?:logged|signed) in|sign in|log in|unauthenticated|invalid_grant|authentication (?:failed|required)/i,
    noAllowance: /quota|resource_exhausted|usage limit|rate limit/i,
    noSession: /conversation .*not found|no such conversation|failed to (?:load|resume)/i,
    tooOld: /flag provided but not defined/i,
    signIn: 'agy login',
    update: 'agy update',
  },
  models: {
    args: ['models'],
    // How hard a model thinks is part of its name here.
    read: (output): ReviewModel[] =>
      output.split('\n').flatMap((line) => {
        const [id = '', name] = line.split('\t').map((part) => part.trim());
        return name ? [{ id, name, efforts: [] }] : [];
      }),
  },

  launch({ run, prompt, schema, sessionId }, { reader: [command, ...args], instructions }) {
    const agent = [
      '---',
      'name: reviewer',
      'description: Reviews code.',
      'mainAgent: true',
      'subagent: false',
      'excludeDefaultComponents: true',
      // Its answer in the form of the schema goes through this one.
      'tools: [finish]',
      '---',
      instructions,
    ];
    return {
      args: [
        ...['--no-server', '--settings', JSON.stringify({ permissions }), '--agent', 'reviewer'],
        ...['--output-format', 'stream-json', '--input-format', 'stream-json'],
        '--disable-slash-commands',
        ...(run.model ? ['--model', run.model] : []),
        ...(schema ? ['--json-schema', JSON.stringify(schema)] : []),
        ...(sessionId ? ['--conversation', sessionId] : []),
      ],
      input: `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`,
      settings: {
        '.gemini/config/agents/reviewer.md': `${agent.join('\n')}\n`,
        '.gemini/config/mcp_config.json': JSON.stringify({
          mcpServers: { code: { command, args } },
        }),
      },
    };
  },

  /** Reads what `agy --output-format stream-json` writes. */
  openReader({ onProgress, onChunk }, checkout) {
    let hasSpoken = false;
    return ({ event: kind, ...rest }) => {
      const told = rest[String(kind)];
      if (!isFields(told)) return {};
      if (kind === 'init') {
        onProgress?.('Reading the change');
        const model = textOf(told.model);
        return model ? { model } : {};
      }
      if (kind === 'step_update' && told.step_type === 'tool') {
        const { state, tool_info: info } = told;
        if (state === 'ACTIVE' && isFields(info)) {
          const step = describeCall(info, checkout);
          if (step) onProgress?.(step);
        }
        if (hasSpoken) onChunk?.('\n\n');
        hasSpoken = false;
      }
      if (kind === 'step_update' && told.step_type === 'agent_response') {
        const text = textOf(told.text_delta);
        if (text) onChunk?.(text);
        hasSpoken ||= text !== null;
      }
      if (kind !== 'result') return {};
      return {
        sessionId: textOf(told.conversation_id),
        resultText: textOf(told.response),
        structuredOutput: told.structured_output,
        ...(told.status !== 'SUCCESS' && {
          error: describeError(told.error) ?? String(told.status),
        }),
      };
    };
  },
};

function describeCall({ parameters }: Record<string, unknown>, checkout: string): string | null {
  if (!isFields(parameters)) return null;
  const input = isFields(parameters.Arguments) ? parameters.Arguments : {};
  return describeRead(String(parameters.ToolName), input, checkout);
}

const describeError = (error: unknown) =>
  textOf(error) ?? (isFields(error) ? textOf(error.message) : null);
