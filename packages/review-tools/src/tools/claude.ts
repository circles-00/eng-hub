import { describeRead, type Fields, isFields, type SelfLimitedTool, textOf } from '../tool';

const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * The code may come from a stranger. `--restricted` keeps Claude's file tools inside the worktree
 * and the library, and ignores all settings, hooks, skills and `CLAUDE.md` files of the repository
 * and the user.
 */
export const claude: SelfLimitedTool = {
  tool: 'claude',
  program: 'claude',
  boxed: false,
  oldestVersion: '2.1.259',
  readers: 'Read, Grep and Glob',
  failures: {
    signedOut: /\/login|authentication_failed|failed to authenticate/i,
    noAllowance: /hit your .*limit|limit reached|usage credits|credit balance/i,
    noSession: /no conversation found/i,
    tooOld: /unknown option/i,
    signIn: 'claude',
    update: 'claude update',
  },
  // It has no command that lists them. These names always mean the newest of their kind.
  models: ['fable', 'opus', 'sonnet', 'haiku'].map((id) => ({
    id,
    name: `Claude ${id.charAt(0).toUpperCase()}${id.slice(1)}`,
    efforts,
  })),

  env: ({ run, home }) => ({
    CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
    ...(run.claudeFolder && { CLAUDE_CONFIG_DIR: `${home}/${run.claudeFolder}` }),
  }),

  args: ({ run, library, schema, sessionId }) => [
    ...['--restricted', '-p', '--output-format', 'stream-json', '--verbose'],
    ...['--tools', 'Read,Grep,Glob,Skill', '--allowedTools', 'Skill'],
    ...['--permission-mode', 'dontAsk', '--permission-prompts', 'none'],
    ...['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--no-chrome'],
    ...['--plugin-dir', library, '--add-dir', library],
    ...['--append-system-prompt-file', `${library}/rules.md`],
    ...(run.model ? ['--model', run.model] : []),
    ...(run.effort ? ['--effort', run.effort] : []),
    ...(schema ? ['--json-schema', JSON.stringify(schema)] : []),
    ...(sessionId ? ['--resume', sessionId, '--fork-session', '--include-partial-messages'] : []),
  ],

  /** Reads what `claude -p --output-format stream-json --verbose` writes. */
  openReader({ onProgress, onChunk }, checkout) {
    let hasSpoken = false;
    return (parsed) => {
      const sessionId = textOf(parsed.session_id);
      const known = sessionId ? { sessionId } : {};
      const { type, event, message } = parsed;
      if (type === 'system' && parsed.subtype === 'init') {
        onProgress?.('Reading the change');
        const model = textOf(parsed.model);
        return { ...known, ...(model && { model }) };
      }
      if (type === 'stream_event' && isFields(event)) {
        // Claude may say something before it reads a file and go on afterwards.
        if (event.type === 'message_start' && hasSpoken) onChunk?.('\n\n');
        if (event.type === 'message_start') hasSpoken = false;
        const delta = event.type === 'content_block_delta' && isFields(event.delta) && event.delta;
        if (delta && delta.type === 'text_delta' && typeof delta.text === 'string') {
          hasSpoken = true;
          onChunk?.(delta.text);
        }
      }
      if (type === 'assistant' && isFields(message) && Array.isArray(message.content)) {
        for (const block of message.content) {
          if (!isFields(block) || block.type !== 'tool_use' || typeof block.name !== 'string') {
            continue;
          }
          const step = describeToolUse(
            block.name,
            isFields(block.input) ? block.input : {},
            checkout,
          );
          if (step) onProgress?.(step);
        }
      }
      if (type !== 'result') return known;
      const resultText = textOf(parsed.result);
      const errors = Array.isArray(parsed.errors) ? parsed.errors.map(String) : [];
      return {
        ...known,
        structuredOutput: parsed.structured_output,
        resultText,
        ...(parsed.is_error === true && { error: resultText || errors.join(' ') }),
      };
    };
  },
};

function describeToolUse(name: string, input: Fields, checkout: string): string | null {
  switch (name) {
    case 'Read':
      return describeRead('read_file', { path: input.file_path }, checkout);
    case 'Grep':
      return describeRead('search_files', input, checkout);
    case 'Glob':
      return describeRead('list_files', { glob: input.pattern }, checkout);
    case 'Skill':
      return `Using the skill ${(textOf(input.skill) ?? '').replace(/^eng-system:/, '')}`;
    case 'StructuredOutput':
      return 'Writing the findings';
    default:
      return null;
  }
}
