import {
  type BackgroundShell,
  type ConversationItem,
  emptySessionDetails,
  type SessionDetails,
  type SessionTelemetry,
  type SubagentSummary,
} from '@eng/contracts';
import { z } from 'zod';
import { withoutStyle } from '../clean-text';
import {
  answerItem,
  type Fields,
  type FileEdit,
  isFields,
  outputItem,
  patchOf,
  pathIn,
  promptItem,
  type Step,
  stepItem,
  textIn,
  written,
} from './items';

const blockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({
    type: z.literal('tool_use'),
    id: z.string(),
    name: z.string(),
    input: z.record(z.string(), z.unknown()),
  }),
  z.object({
    type: z.literal('tool_result'),
    tool_use_id: z.string(),
    content: z.unknown().optional(),
    is_error: z.boolean().optional(),
  }),
  z.object({ type: z.literal('image') }),
]);

const usageSchema = z.object({
  input_tokens: z.number().optional(),
  cache_creation_input_tokens: z.number().optional(),
  cache_read_input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
});

const messageSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  usage: usageSchema.optional(),
  content: z.union([z.string(), z.array(z.unknown())]),
});

const recordSchema = z.object({
  type: z.enum(['user', 'assistant', 'system', 'attachment', 'progress']),
  uuid: z.string(),
  timestamp: z.string().optional(),
  subtype: z.string().optional(),
  durationMs: z.number().optional(),
  parentToolUseID: z.string().optional(),
  isMeta: z.boolean().optional(),
  isSidechain: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  message: messageSchema.optional(),
  toolUseResult: z.unknown().optional(),
  content: z.unknown().optional(),
  attachment: z.unknown().optional(),
  data: z.unknown().optional(),
});

/** What the user sent while it was at work, and it read in the middle of that. */
const queuedSchema = z.object({
  type: z.literal('queued_command'),
  prompt: z.string(),
  commandMode: z.string(),
});

const hunksSchema = z.array(
  z.object({
    oldStart: z.number(),
    oldLines: z.number(),
    newStart: z.number(),
    newLines: z.number(),
    lines: z.array(z.string()),
  }),
);

type Hunks = z.infer<typeof hunksSchema>;

const patchSchema = z.object({ filePath: z.string(), structuredPatch: hunksSchema });

/** What a shell command changed in files. */
const shellEditSchema = z.object({
  bashEditDiff: z.object({
    /** Only some of them, when there are many. */
    files: z.array(z.object({ filePath: z.string(), hunks: hunksSchema })),
    moreFiles: z.number(),
    changedFiles: z.array(z.string()),
    createdFiles: z.array(z.string()).optional(),
    deletedFiles: z.array(z.string()).optional(),
  }),
});

const todosSchema = z.array(z.object({ content: z.string(), status: z.string() }));

/** Around a prompt that did not come in key by key. */
const pasteMark = /<\/?pasted_content id="[^"]*">\n?/g;
/** Stands in the file after an interrupted turn, when the conversation goes on. Nobody said it. */
const filler = 'No response requested.';

const longestOutput = 20_000;
const longestResult = 10_000;
const maxRecentSteps = 8;

interface TrackedShell extends BackgroundShell {
  outputFile: string | null;
}

interface TrackedSubagent extends SubagentSummary {
  transcriptId: string | null;
}

interface UsageEntry {
  input: number;
  output: number;
  cached: number;
  contextUsed: number;
}

interface TrackedTask {
  text: string;
  state: 'open' | 'now' | 'done';
}

/** Reads the records that Claude Code adds to the file of a conversation, one line each. */
export function claudeReader(folder: string) {
  const items = new Map<string, ConversationItem>();
  const bashToolUses = new Set<string>();
  const shells = new Map<string, TrackedShell>();
  const shellByToolUse = new Map<string, string>();
  const subagents = new Map<string, TrackedSubagent>();
  const subagentByTranscript = new Map<string, string>();
  const usageByMessage = new Map<string, UsageEntry>();
  const tasks = new Map<string, TrackedTask>();
  const taskToolUse = new Map<string, string>();
  const planId = 'plan';

  let nextTaskNumber = 1;
  let model: string | null = null;
  let turnStartedAt: string | null = null;
  let lastTurnMs: number | null = null;
  let hasExplicitDuration = false;
  let lastContextUsed: number | null = null;

  function syncTaskPlan() {
    if (tasks.size === 0) return;
    items.delete(planId);
    items.set(planId, {
      id: planId,
      kind: 'plan',
      steps: [...tasks.values()],
    });
  }

  function recordUsage(messageId: string, usage: z.infer<typeof usageSchema>) {
    const input = Math.max(0, Math.round(usage.input_tokens ?? 0));
    const output = Math.max(0, Math.round(usage.output_tokens ?? 0));
    const cached = Math.max(
      0,
      Math.round((usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)),
    );
    const contextUsed = input + cached;
    usageByMessage.set(messageId, { input, output, cached, contextUsed });
    if (contextUsed > 0) lastContextUsed = contextUsed;
  }

  function readUse(id: string, name: string, input: Fields, at: string | null) {
    const todos = name === 'TodoWrite' ? todosSchema.safeParse(input.todos) : undefined;
    if (todos?.success) {
      tasks.clear();
      // One plan, where it was last changed.
      items.delete(planId);
      items.set(planId, {
        id: planId,
        kind: 'plan',
        steps: todos.data.map(({ content, status }) => ({
          text: content,
          state: planStateOf(status),
        })),
      });
      return;
    }

    if (name === 'TaskCreate') {
      const subject = textIn(input.subject) ?? textIn(input.description);
      if (subject) {
        const key = String(nextTaskNumber++);
        tasks.set(key, { text: subject, state: 'open' });
        taskToolUse.set(id, key);
        syncTaskPlan();
      }
      return;
    }

    if (name === 'TaskUpdate') {
      const taskId =
        textIn(input.taskId) ?? (typeof input.taskId === 'number' ? String(input.taskId) : null);
      const status = textIn(input.status);
      const subject = textIn(input.subject);
      if (taskId) {
        if (status === 'deleted') {
          tasks.delete(taskId);
        } else {
          const existing = tasks.get(taskId);
          if (existing) {
            if (subject) existing.text = subject;
            if (status) existing.state = planStateOf(status);
          } else if (subject) {
            tasks.set(taskId, { text: subject, state: status ? planStateOf(status) : 'open' });
          }
        }
        syncTaskPlan();
      }
      return;
    }

    if (name === 'Bash') {
      bashToolUses.add(id);
      if (input.run_in_background === true) {
        const command = textIn(input.command) ?? 'Shell';
        const shell: TrackedShell = {
          id,
          command,
          description: textIn(input.description),
          state: 'running',
          exitCode: null,
          startedAt: at,
          endedAt: null,
          durationMs: null,
          output: null,
          hasLiveOutput: false,
          canStop: false,
          outputFile: null,
        };
        shells.set(id, shell);
        shellByToolUse.set(id, id);
      }
    }

    if (name === 'Agent' || name === 'Task') {
      const prompt = textIn(input.prompt);
      const title =
        textIn(input.description) ?? (prompt ? firstLineOf(prompt) : null) ?? 'Subagent';
      const role = textIn(input.subagent_type) ?? textIn(input.name);
      subagents.set(id, {
        id,
        title,
        role,
        prompt,
        state: 'working',
        startedAt: at,
        endedAt: null,
        durationMs: null,
        stepCount: 0,
        recentSteps: [],
        result: null,
        hasConversation: false,
        transcriptId: null,
      });
    }

    if (name === 'TaskStop' || name === 'KillShell') {
      const targetId = textIn(input.task_id) ?? textIn(input.shell_id);
      if (targetId) {
        const shell = findShell(targetId);
        if (shell && shell.state === 'running') {
          shell.state = 'stopped';
          shell.endedAt = at;
          shell.durationMs = durationBetween(shell.startedAt, at) ?? shell.durationMs;
        }
        const sub = findSubagent(targetId);
        if (sub && sub.state === 'working') {
          sub.state = 'stopped';
          sub.endedAt = at;
          sub.durationMs = durationBetween(sub.startedAt, at) ?? sub.durationMs;
        }
      }
    }

    items.set(id, stepItem({ id, state: 'running', ...describeUse(name, input, folder) }));
  }

  function findShell(id: string): TrackedShell | undefined {
    const mapped = shellByToolUse.get(id) ?? id;
    return shells.get(mapped) ?? shells.get(id);
  }

  function findSubagent(id: string): TrackedSubagent | undefined {
    const mapped = subagentByTranscript.get(id) ?? id;
    return subagents.get(mapped) ?? subagents.get(id);
  }

  function bindShellId(oldId: string, newId: string): TrackedShell | undefined {
    const shell = shells.get(oldId);
    if (!shell || oldId === newId) return shell;
    shells.delete(oldId);
    shell.id = newId;
    shells.set(newId, shell);
    for (const [toolUseId, mapped] of shellByToolUse) {
      if (mapped === oldId) shellByToolUse.set(toolUseId, newId);
    }
    return shell;
  }

  function readShellResult(
    toolUseId: string,
    step: Step,
    contentText: string,
    isError: boolean,
    result: unknown,
    at: string | null,
  ) {
    const fields = isFields(result) ? result : {};
    const existing = findShell(toolUseId);
    const structuredBgId =
      textIn(fields.backgroundTaskId) ?? textIn(fields.task_id) ?? textIn(fields.shell_id);
    const structuredFile = safeTaskOutputFile(
      textIn(fields.backgroundOutputPath) ?? textIn(fields.outputFile),
    );
    // Only track background shells that were explicitly started in the background or have
    // structured background metadata from Claude — never parse untrusted stdout/file text.
    if (!existing && !structuredBgId && !structuredFile) return;

    const canonicalId = structuredBgId ?? existing?.id ?? toolUseId;
    let shell = existing ? bindShellId(existing.id, canonicalId) : undefined;
    if (!shell) {
      shell = {
        id: canonicalId,
        command: step.input ?? step.title,
        description: null,
        state: 'running',
        exitCode: null,
        startedAt: at,
        endedAt: null,
        durationMs: null,
        output: null,
        hasLiveOutput: false,
        canStop: false,
        outputFile: null,
      };
      shells.set(canonicalId, shell);
    }
    shellByToolUse.set(toolUseId, canonicalId);
    if (structuredFile) {
      shell.outputFile = structuredFile;
      shell.hasLiveOutput = true;
      shell.canStop = true;
    }
    const combinedOutput = [textIn(fields.stdout), textIn(fields.stderr)]
      .filter(Boolean)
      .join('\n');
    if (combinedOutput) shell.output = shortenText(withoutStyle(combinedOutput), longestOutput);
    else if (contentText && !shell.output) {
      shell.output = shortenText(withoutStyle(contentText), longestOutput);
    }
    if (typeof fields.exitCode === 'number') shell.exitCode = Math.trunc(fields.exitCode);
    if (isError && !structuredFile && !structuredBgId) {
      shell.state = 'failed';
      shell.endedAt = at;
      shell.durationMs = durationBetween(shell.startedAt, at) ?? shell.durationMs;
    }
  }

  function readSubagentResult(
    toolUseId: string,
    contentText: string,
    isError: boolean,
    result: unknown,
    at: string | null,
  ) {
    const sub = subagents.get(toolUseId);
    if (!sub) return;
    const fields = isFields(result) ? result : {};
    const agentId =
      textIn(fields.agentId) ?? textIn(fields.agent_id) ?? extractAgentId(contentText);
    if (agentId) {
      sub.transcriptId = agentId;
      sub.hasConversation = true;
      subagentByTranscript.set(agentId, sub.id);
    }
    if (typeof fields.totalDurationMs === 'number' && fields.totalDurationMs >= 0) {
      sub.durationMs = Math.round(fields.totalDurationMs);
    }
    if (typeof fields.totalToolUseCount === 'number' && fields.totalToolUseCount >= 0) {
      sub.stepCount = Math.max(sub.stepCount, Math.trunc(fields.totalToolUseCount));
    }
    const status = textIn(fields.status);
    const isAsync = status === 'async_launched' || fields.isAsync === true;
    if (!isAsync) {
      sub.state =
        isError || status === 'failed' ? 'failed' : status === 'stopped' ? 'stopped' : 'done';
      sub.endedAt = at;
      if (sub.durationMs === null) {
        sub.durationMs = durationBetween(sub.startedAt, at);
      }
      const resultText = textOf(fields.content) || contentText;
      if (resultText.trim())
        sub.result = shortenText(withoutStyle(resultText.trim()), longestResult);
    }
  }

  function readTaskNotification(text: string, at: string | null) {
    if (!text.includes('<task-notification>')) return;
    const taskId = tagValue(text, 'task-id');
    const status = tagValue(text, 'status');
    const outputFile = tagValue(text, 'output-file');
    const summary = tagValue(text, 'summary');
    const result = tagValue(text, 'result');
    const exitRaw = tagValue(text, 'exit-code');
    const exitCode =
      exitRaw !== null && /^-?\d+$/.test(exitRaw)
        ? Number(exitRaw)
        : extractExitCode(summary ?? result ?? '');

    if (!taskId) return;
    const shell = findShell(taskId);
    if (shell) {
      const safeFile = safeTaskOutputFile(outputFile);
      if (safeFile) {
        shell.outputFile = safeFile;
        shell.hasLiveOutput = true;
      }
      if (status) shell.state = shellStateOf(status);
      if (exitCode !== null) shell.exitCode = exitCode;
      if (shell.state !== 'running') {
        shell.endedAt = at;
        shell.durationMs = durationBetween(shell.startedAt, at) ?? shell.durationMs;
      }
      const shown = result || summary;
      if (shown) shell.output = shortenText(withoutStyle(shown), longestOutput);
      return;
    }

    const sub = findSubagent(taskId);
    if (sub) {
      if (status) sub.state = subagentStateOf(status);
      if (sub.state !== 'working') {
        sub.endedAt = at;
        sub.durationMs = durationBetween(sub.startedAt, at) ?? sub.durationMs;
      }
      const shown = result || summary;
      if (shown) sub.result = shortenText(withoutStyle(shown), longestResult);
    }
  }

  function readProgress(parentToolUseId: string | undefined, data: unknown) {
    if (!isFields(data)) return;
    const agentId = textIn(data.agentId) ?? textIn(data.agent_id);
    const sub =
      (parentToolUseId ? subagents.get(parentToolUseId) : undefined) ??
      (agentId ? findSubagent(agentId) : undefined);
    if (!sub) return;
    if (agentId && !sub.transcriptId) {
      sub.transcriptId = agentId;
      sub.hasConversation = true;
      subagentByTranscript.set(agentId, sub.id);
    }
    const inner = isFields(data.message) ? data.message : undefined;
    const nested = inner && isFields(inner.message) ? inner.message : inner;
    const content = nested?.content;
    if (!Array.isArray(content)) return;
    for (const part of content) {
      const block = blockSchema.safeParse(part).data;
      if (block?.type === 'tool_use') {
        sub.stepCount += 1;
        const { title } = describeUse(block.name, block.input, folder);
        sub.recentSteps.push(title);
        if (sub.recentSteps.length > maxRecentSteps) {
          sub.recentSteps.splice(0, sub.recentSteps.length - maxRecentSteps);
        }
      }
    }
  }

  function readResult(
    id: string,
    content: unknown,
    isError: boolean,
    result: unknown,
    at: string | null,
  ) {
    const taskKey = taskToolUse.get(id);
    if (taskKey) {
      const fields = isFields(result) ? result : {};
      const taskObj = isFields(fields.task) ? fields.task : undefined;
      const realId = textIn(taskObj?.id);
      if (realId && realId !== taskKey) {
        const entry = tasks.get(taskKey);
        if (entry) {
          tasks.delete(taskKey);
          tasks.set(realId, entry);
          syncTaskPlan();
        }
      }
      return;
    }

    const contentText = textOf(content);
    if (subagents.has(id)) {
      readSubagentResult(id, contentText, isError, result, at);
    }

    const step = items.get(id);
    if (step?.kind !== 'step') return;

    if (bashToolUses.has(id)) {
      readShellResult(id, step, contentText, isError, result, at);
    }

    const shell = shellEditSchema.safeParse(result).data?.bashEditDiff;
    if (shell && shell.files.length + shell.changedFiles.length > 0) {
      const changes = changesOf(shell, folder);
      const [first] = changes;
      const count = Math.max(changes.length, shell.files.length + shell.moreFiles);
      const title =
        count > 1
          ? `Edit ${count} files`
          : `${first?.status === 'added' ? 'Write' : 'Edit'} ${first?.path}`;
      const state = isError ? 'failed' : 'done';
      // What it did to files counts also when it failed after that.
      items.set(id, stepItem({ ...step, title, state, output: contentText, changes }));
      return;
    }
    const patched = patchSchema.safeParse(result).data;
    const changes = patched?.structuredPatch.length
      ? [
          {
            path: pathIn(folder, patched.filePath),
            status: 'modified' as const,
            patch: patchFrom(patched.structuredPatch),
          },
        ]
      : step.changes;
    const done: Step = stepItem({
      ...step,
      state: isError ? 'failed' : 'done',
      // The change itself says more than that it was made.
      output: changes.length > 0 && !isError ? null : contentText,
      changes: isError ? [] : changes,
    });
    items.set(id, { ...done, cut: done.cut || step.cut });
  }

  /** What a command wrote. */
  function readOutput(id: string, text: string) {
    const [, said = ''] = /^<local-command-std\w+>([\s\S]*?)<\/local-command-std/.exec(text) ?? [];
    const shown = withoutStyle(said).trim();
    if (shown && !shown.startsWith('(no content)')) items.set(id, outputItem(id, shown));
  }

  function readPrompt(id: string, text: string, at: string | null) {
    if (text.includes('<task-notification>')) {
      readTaskNotification(text, at);
      return;
    }
    const command = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1];
    const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1];
    if (command) {
      items.set(id, promptItem(id, [command, args].filter(Boolean).join(' ')));
      return;
    }
    if (text.startsWith('[Request interrupted')) {
      items.set(id, { id, kind: 'note', text: 'You stopped it here.' });
      return;
    }
    if (text.startsWith('<local-command-std')) {
      readOutput(id, text);
      return;
    }
    // What the tool tells the model about itself.
    if (!/^<(local-command|system-|task-|bash-)/.test(text)) {
      if (at) {
        turnStartedAt = at;
        hasExplicitDuration = false;
      }
      items.set(id, promptItem(id, text.replaceAll(pasteMark, '').trim()));
    }
  }

  function buildTelemetry(): SessionTelemetry {
    let input = 0;
    let output = 0;
    let cached = 0;
    for (const entry of usageByMessage.values()) {
      input += entry.input;
      output += entry.output;
      cached += entry.cached;
    }
    const hasTokens = usageByMessage.size > 0;
    const limit = model ? contextLimitOf(model) : null;
    return {
      turnStartedAt,
      lastTurnMs,
      model,
      tokens: hasTokens ? { input, output, cached: cached > 0 ? cached : null } : null,
      context: lastContextUsed !== null ? { used: lastContextUsed, limit } : null,
    };
  }

  return {
    read(line: unknown) {
      const record = recordSchema.safeParse(line);
      if (!record.success) return;
      const {
        type,
        uuid,
        timestamp,
        subtype,
        durationMs,
        parentToolUseID,
        message,
        isMeta,
        isSidechain,
        toolUseResult,
        data,
      } = record.data;
      const at = isoTimestamp(timestamp);

      if (type === 'progress') {
        readProgress(parentToolUseID, data);
        return;
      }

      if (subtype === 'compact_boundary') {
        items.set(uuid, { id: uuid, kind: 'note', text: 'The conversation was shortened here.' });
      }
      if (subtype === 'turn_duration' && typeof durationMs === 'number' && durationMs >= 0) {
        lastTurnMs = Math.round(durationMs);
        hasExplicitDuration = true;
      }
      if (subtype === 'local_command' && typeof record.data.content === 'string') {
        readPrompt(uuid, record.data.content, at);
      }
      const queued = queuedSchema.safeParse(record.data.attachment).data;
      if (queued && !isMeta && !isSidechain) {
        if (queued.commandMode === 'task-notification') {
          readTaskNotification(queued.prompt, at);
        } else if (queued.commandMode === 'prompt') {
          readPrompt(uuid, queued.prompt, at);
        }
      }
      if (!message || isMeta || isSidechain || record.data.isCompactSummary) return;

      if (type === 'assistant') {
        if (message.model) model = message.model;
        if (message.usage) recordUsage(message.id ?? uuid, message.usage);
        if (at && turnStartedAt && !hasExplicitDuration) {
          const elapsed = durationBetween(turnStartedAt, at);
          if (elapsed !== null) lastTurnMs = elapsed;
        }
      }

      const content =
        typeof message.content === 'string'
          ? [{ type: 'text', text: message.content }]
          : message.content;
      for (const [index, each] of content.entries()) {
        const block = blockSchema.safeParse(each).data;
        const id = `${uuid}/${index}`;
        if (block?.type === 'tool_use') readUse(block.id, block.name, block.input, at);
        else if (block?.type === 'tool_result') {
          readResult(block.tool_use_id, block.content, block.is_error ?? false, toolUseResult, at);
        } else if (block?.type === 'image') items.set(id, promptItem(id, 'A picture'));
        else if (block?.type === 'text' && block.text.trim()) {
          if (type === 'user') readPrompt(id, block.text, at);
          else if (block.text !== filler) items.set(id, answerItem(id, block.text));
        }
      }
    },
    items: () => [...items.values()],
    details(): SessionDetails {
      return {
        ...emptySessionDetails,
        shells: [...shells.values()].map(({ outputFile: _, ...shell }) => ({ ...shell })),
        subagents: [...subagents.values()].map(({ transcriptId: _, ...sub }) => ({
          ...sub,
          recentSteps: [...sub.recentSteps],
        })),
        telemetry: buildTelemetry(),
      };
    },
    shellFile(shellId: string): string | null {
      return findShell(shellId)?.outputFile ?? null;
    },
    subagentTranscriptId(subagentId: string): string | null {
      return findSubagent(subagentId)?.transcriptId ?? null;
    },
  };
}

const patchFrom = (hunks: Hunks) =>
  hunks
    .map(({ oldStart, oldLines, newStart, newLines, lines }) =>
      [`@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`, ...lines].join('\n'),
    )
    .join('\n');

function changesOf(
  {
    files,
    changedFiles,
    createdFiles,
    deletedFiles,
  }: z.infer<typeof shellEditSchema>['bashEditDiff'],
  folder: string,
): FileEdit[] {
  const created = new Set(createdFiles);
  const deleted = new Set(deletedFiles);
  const hunksOf = new Map(files.map(({ filePath, hunks }) => [filePath, hunks]));
  return [...new Set([...hunksOf.keys(), ...changedFiles, ...created, ...deleted])].map((path) => {
    const hunks = hunksOf.get(path) ?? [];
    const isGone =
      deleted.has(path) ||
      (hunks.length > 0 && hunks.every(({ newLines, newStart }) => newLines + newStart === 0));
    return {
      path: pathIn(folder, path),
      status: created.has(path) ? 'added' : isGone ? 'removed' : 'modified',
      patch: hunks.length > 0 ? patchFrom(hunks) : null,
    };
  });
}

function describeUse(name: string, input: Fields, folder: string) {
  const path = textIn(input.file_path) ?? textIn(input.notebook_path);
  const shown = path && pathIn(folder, path);
  const change = (status: FileEdit['status'], patch: string | null) =>
    shown ? { changes: [{ path: shown, status, patch }] } : {};
  switch (name) {
    case 'Bash':
      return { title: textIn(input.command) ?? name, input: textIn(input.command) };
    case 'Read':
      return { title: `Read ${shown}` };
    case 'Edit': {
      const [before, after] = [textIn(input.old_string) ?? '', textIn(input.new_string) ?? ''];
      return { title: `Edit ${shown}`, ...change('modified', patchOf(before, after)) };
    }
    case 'Write':
      return {
        title: `Write ${shown}`,
        ...change('added', patchOf('', textIn(input.content) ?? '')),
      };
    case 'ExitPlanMode':
      return { title: 'Propose a plan', input: textIn(input.plan) };
    default: {
      const about = ['pattern', 'query', 'url', 'description', 'skill', 'path']
        .map((key) => textIn(input[key]))
        .find((text) => text !== null);
      return { title: about ? `${name}: ${about}` : name, input: written(input) };
    }
  }
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .flatMap((part) => (isFields(part) ? (textIn(part.text) ?? `[${textIn(part.type)}]`) : []))
    .join('\n');
}

function isoTimestamp(value: string | undefined): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function durationBetween(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
}

function planStateOf(status: string): 'open' | 'now' | 'done' {
  if (status === 'completed' || status === 'done') return 'done';
  if (status === 'in_progress' || status === 'now') return 'now';
  return 'open';
}

function shellStateOf(status: string): BackgroundShell['state'] {
  const lower = status.toLowerCase();
  if (lower === 'completed' || lower === 'done') return 'done';
  if (lower === 'failed' || lower === 'error') return 'failed';
  if (lower === 'killed' || lower === 'stopped' || lower === 'cancelled') return 'stopped';
  return 'running';
}

function subagentStateOf(status: string): SubagentSummary['state'] {
  const lower = status.toLowerCase();
  if (lower === 'completed' || lower === 'done') return 'done';
  if (lower === 'failed' || lower === 'error') return 'failed';
  if (lower === 'killed' || lower === 'stopped' || lower === 'cancelled') return 'stopped';
  return 'working';
}

function tagValue(text: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  const value = match?.[1]?.trim();
  return value || null;
}

/**
 * Accepts only regular-path locations inside Claude's temp task output directory, with no traversal
 * or control characters. Rejects arbitrary paths such as `/etc/passwd` or `/dev/null`.
 */
export function safeTaskOutputFile(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/[\p{Cc}\p{Cf}]/u.test(value)) return null;
  if (/(?:^|\/)\.\.(?:\/|$)/.test(value)) return null;
  const allowed =
    /^(\/(?:private\/)?tmp\/claude(?:-[A-Za-z0-9._-]+)?|\/var\/folders\/[^/]+\/[^/]+\/T\/claude(?:-[A-Za-z0-9._-]+)?)\/.+$/;
  return allowed.test(value) ? value : null;
}

function extractAgentId(text: string): string | null {
  return /\bagentId:\s*([A-Za-z0-9._-]+)/.exec(text)?.[1] ?? null;
}

function extractExitCode(text: string): number | null {
  const match = /\bexit(?:ed with)? code\s+(-?\d+)/i.exec(text)?.[1];
  return match !== undefined ? Number(match) : null;
}

function firstLineOf(text: string): string {
  const [line = ''] = text.trim().split('\n');
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

function shortenText(text: string, most: number): string {
  return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}

function contextLimitOf(model: string): number | null {
  const lower = model.toLowerCase();
  if (lower.includes('[1m]') || lower.endsWith('-1m')) return 1_000_000;
  if (lower.startsWith('claude-')) return 200_000;
  return null;
}
