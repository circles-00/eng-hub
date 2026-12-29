import type { ConversationItem } from '@eng/contracts';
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

const recordSchema = z.object({
  type: z.enum(['user', 'assistant', 'system', 'attachment']),
  uuid: z.string(),
  subtype: z.string().optional(),
  isMeta: z.boolean().optional(),
  isSidechain: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  message: z.object({ content: z.union([z.string(), z.array(z.unknown())]) }).optional(),
  toolUseResult: z.unknown().optional(),
  content: z.unknown().optional(),
  attachment: z.unknown().optional(),
});

/** What the user sent while it was at work, and it read in the middle of that. */
const queuedSchema = z.object({
  type: z.literal('queued_command'),
  prompt: z.string(),
  commandMode: z.literal('prompt'),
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

/** Reads the records that Claude Code adds to the file of a conversation, one line each. */
export function claudeReader(folder: string) {
  const items = new Map<string, ConversationItem>();
  const planId = 'plan';

  function readUse(id: string, name: string, input: Fields) {
    const todos = name === 'TodoWrite' ? todosSchema.safeParse(input.todos) : undefined;
    if (todos?.success) {
      // One plan, where it was last changed.
      items.delete(planId);
      items.set(planId, {
        id: planId,
        kind: 'plan',
        steps: todos.data.map(({ content, status }) => ({
          text: content,
          state: status === 'completed' ? 'done' : status === 'in_progress' ? 'now' : 'open',
        })),
      });
      return;
    }
    items.set(id, stepItem({ id, state: 'running', ...describeUse(name, input, folder) }));
  }

  function readResult(id: string, content: unknown, isError: boolean, result: unknown) {
    const step = items.get(id);
    if (step?.kind !== 'step') return;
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
      items.set(id, stepItem({ ...step, title, state, output: textOf(content), changes }));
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
      output: changes.length > 0 && !isError ? null : textOf(content),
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

  function readPrompt(id: string, text: string) {
    const command = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1];
    const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1];
    if (command) items.set(id, promptItem(id, [command, args].filter(Boolean).join(' ')));
    else if (text.startsWith('[Request interrupted')) {
      items.set(id, { id, kind: 'note', text: 'You stopped it here.' });
    } else if (text.startsWith('<local-command-std')) readOutput(id, text);
    // What the tool tells the model about itself.
    else if (!/^<(local-command|system-|task-|bash-)/.test(text)) {
      items.set(id, promptItem(id, text.replaceAll(pasteMark, '').trim()));
    }
  }

  return {
    read(line: unknown) {
      const record = recordSchema.safeParse(line);
      if (!record.success) return;
      const { type, uuid, subtype, message, isMeta, isSidechain, toolUseResult } = record.data;
      if (subtype === 'compact_boundary') {
        items.set(uuid, { id: uuid, kind: 'note', text: 'The conversation was shortened here.' });
      }
      if (subtype === 'local_command' && typeof record.data.content === 'string') {
        readPrompt(uuid, record.data.content);
      }
      const queued = queuedSchema.safeParse(record.data.attachment).data;
      if (queued && !isMeta && !isSidechain) readPrompt(uuid, queued.prompt);
      if (!message || isMeta || isSidechain || record.data.isCompactSummary) return;
      const content =
        typeof message.content === 'string'
          ? [{ type: 'text', text: message.content }]
          : message.content;
      for (const [index, each] of content.entries()) {
        const block = blockSchema.safeParse(each).data;
        const id = `${uuid}/${index}`;
        if (block?.type === 'tool_use') readUse(block.id, block.name, block.input);
        else if (block?.type === 'tool_result') {
          readResult(block.tool_use_id, block.content, block.is_error ?? false, toolUseResult);
        } else if (block?.type === 'image') items.set(id, promptItem(id, 'A picture'));
        else if (block?.type === 'text' && block.text.trim()) {
          if (type === 'user') readPrompt(id, block.text);
          else if (block.text !== filler) items.set(id, answerItem(id, block.text));
        }
      }
    },
    items: () => [...items.values()],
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
