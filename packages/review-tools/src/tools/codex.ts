import type { ReviewModel } from '@eng/contracts';
import { z } from 'zod';
import { type BoxedTool, describeRead, isFields, textOf } from '../tool';

/** Without these it has nothing left that runs, writes or fetches. */
const offFeatures = [
  ...['shell_tool', 'unified_exec', 'shell_snapshot', 'view_image', 'image_generation'],
  ...['apps', 'plugins', 'hooks', 'tool_suggest', 'goals', 'sleep_tool'],
  ...['browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'in_app_browser'],
  ...['computer_use', 'code_mode_host', 'skill_mcp_dependency_install', 'daemon_auto_start'],
];

const catalogueSchema = z.object({
  models: z.array(
    z.object({
      slug: z.string(),
      display_name: z.string().optional(),
      visibility: z.string().optional(),
      supported_reasoning_levels: z.array(z.object({ effort: z.string() })).default([]),
    }),
  ),
});

export const codex: BoxedTool = {
  tool: 'codex',
  program: 'codex',
  boxed: true,
  signInFile: '.codex/auth.json',
  // Some models need a second program that comes with it.
  packageFile: 'codex-package.json',
  oldestVersion: '0.179.0',
  readers: 'the tools read_file, search_files and list_files of the server "code"',
  failures: {
    signedOut: /401 unauthorized|not logged in|log ?in again|refresh token|sign in again/i,
    noAllowance: /usage limit|quota|out of credits|insufficient_quota/i,
    noSession: /no rollout found|no (?:saved )?(?:session|thread|conversation) (?:was )?found/i,
    tooOld: /unknown (?:field|configuration|variant)|unexpected argument/i,
    signIn: 'codex login',
    update: 'codex update',
  },
  models: {
    args: ['debug', 'models'],
    read: (output): ReviewModel[] =>
      catalogueSchema
        .parse(JSON.parse(output))
        .models.filter(({ visibility }) => visibility !== 'hide')
        .map(({ slug, display_name, supported_reasoning_levels }) => ({
          id: slug,
          name: display_name ?? slug,
          efforts: supported_reasoning_levels.map(({ effort }) => effort),
        })),
  },

  launch({ run, prompt, schema, sessionId }, { reader: [program, ...args], folder, instructions }) {
    // JSON's strings are also TOML's.
    const text = JSON.stringify;
    const settings = [
      ...(run.model ? [`model = ${text(run.model)}`] : []),
      ...(run.effort ? [`model_reasoning_effort = ${text(run.effort)}`] : []),
      `developer_instructions = ${text(instructions)}`,
      'web_search = "disabled"',
      'approval_policy = "never"',
      'sandbox_mode = "read-only"',
      'project_doc_max_bytes = 0',
      'check_for_update_on_startup = false',
      '[history]\npersistence = "none"',
      '[analytics]\nenabled = false',
      '[skills.bundled]\nenabled = false',
      '[agents]\nenabled = false',
      '[features]',
      ...offFeatures.map((name) => `${name} = false`),
      '[mcp_servers.code]',
      `command = ${text(program)}`,
      `args = ${text(args)}`,
      'required = true',
      'default_tools_approval_mode = "approve"',
    ];
    return {
      args: [
        ...['exec', ...(sessionId ? ['resume'] : [])],
        ...['--json', '--skip-git-repo-check', '--strict-config', '--ignore-rules'],
        ...(sessionId ? [] : ['--no-subagents']),
        ...(schema ? ['--output-schema', `${folder}/.codex/review.schema.json`] : []),
        ...(sessionId ? [sessionId] : []),
        '-',
      ],
      input: prompt,
      settings: {
        '.codex/config.toml': `${settings.join('\n')}\n`,
        ...(schema && { '.codex/review.schema.json': JSON.stringify(schema) }),
      },
    };
  },

  /** Reads what `codex exec --json` writes. It tells each message once it is complete. */
  openReader({ onProgress, onChunk }, checkout) {
    let hasSpoken = false;
    return ({ type, thread_id, item, error, message }) => {
      if (type === 'thread.started') {
        onProgress?.('Reading the change');
        return { sessionId: textOf(thread_id) };
      }
      if (type === 'item.started' && isFields(item) && item.type === 'mcp_tool_call') {
        const input = isFields(item.arguments) ? item.arguments : {};
        const step = describeRead(String(item.tool), input, checkout);
        if (step) onProgress?.(step);
      }
      if (type === 'item.completed' && isFields(item) && item.type === 'agent_message') {
        const text = textOf(item.text);
        if (!text) return {};
        onChunk?.(hasSpoken ? `\n\n${text}` : text);
        hasSpoken = true;
        return { resultText: text, structuredOutput: parseJson(text) };
      }
      if (type === 'turn.failed') {
        return { error: (isFields(error) && textOf(error.message)) || 'It gave no reason.' };
      }
      // It also tells these while it tries again, so only a turn that completes clears them.
      if (type === 'error') return { error: textOf(message) };
      return type === 'turn.completed' ? { error: null } : {};
    };
  },
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
