import type { ConversationItem } from '@eng/contracts';
import { z } from 'zod';
import {
  answerItem,
  type FileEdit,
  isFields,
  patchOf,
  pathIn,
  promptItem,
  type Step,
  stepItem,
  textIn,
  written,
} from './items';

const chunkSchema = z.object({
  content: z.looseObject({ type: z.string(), text: z.string().optional() }),
  messageId: z.string().optional(),
});

const updateSchema = z.discriminatedUnion('sessionUpdate', [
  chunkSchema.extend({ sessionUpdate: z.literal('user_message_chunk') }),
  chunkSchema.extend({ sessionUpdate: z.literal('agent_message_chunk') }),
  z.object({
    sessionUpdate: z.literal('tool_call'),
    toolCallId: z.string(),
    title: z.string(),
    kind: z.string().optional(),
    status: z.string().optional(),
    rawInput: z.unknown().optional(),
    rawOutput: z.unknown().optional(),
    content: z.array(z.looseObject({ type: z.string() })).optional(),
  }),
  z.object({
    sessionUpdate: z.literal('plan'),
    entries: z.array(z.object({ content: z.string(), status: z.string() })),
  }),
]);

const diffSchema = z.object({
  type: z.literal('diff'),
  path: z.string(),
  oldText: z.string().nullish(),
  newText: z.string(),
});

const states: Record<string, Step['state']> = {
  pending: 'running',
  in_progress: 'running',
  completed: 'done',
  failed: 'failed',
};

/**
 * Turns the updates with which `agy` repeats a conversation into what a page shows. One that it
 * still works on or asks about is told as failed, so those at the end count as running until it
 * waits again.
 */
export function itemsOfUpdates(
  updates: readonly unknown[],
  folder: string,
  isBusy: boolean,
): ConversationItem[] {
  const items: ConversationItem[] = [];
  for (const value of updates) {
    const update = updateSchema.safeParse(value).data;
    if (!update) continue;
    if (update.sessionUpdate === 'plan') {
      const old = items.findIndex(({ kind }) => kind === 'plan');
      if (old >= 0) items.splice(old, 1);
      const steps = update.entries.map(({ content, status }) => ({
        text: content,
        state:
          status === 'completed'
            ? ('done' as const)
            : status === 'in_progress'
              ? ('now' as const)
              : ('open' as const),
      }));
      items.push({ id: 'plan', kind: 'plan', steps });
    } else if (update.sessionUpdate === 'tool_call') items.push(describeStep(update, folder));
    else {
      const { content, messageId, sessionUpdate } = update;
      const text = content.text ?? `[${content.type}]`;
      const kind = sessionUpdate === 'user_message_chunk' ? 'prompt' : 'answer';
      const id = `${kind}/${messageId ?? items.length}`;
      const last = items.at(-1);
      if (last?.id === id && last.kind === kind) last.text += text;
      else items.push(kind === 'prompt' ? promptItem(id, text) : answerItem(id, text));
    }
  }
  if (!isBusy) return items;
  const settled = items.findLastIndex((item) => item.kind !== 'step' || item.state !== 'failed');
  return items.map((item, index) =>
    index > settled && item.kind === 'step' ? { ...item, state: 'running', output: null } : item,
  );
}

type ToolCall = z.infer<typeof updateSchema> & { sessionUpdate: 'tool_call' };

function describeStep(call: ToolCall, folder: string): Step {
  const { toolCallId: id, title, kind, status = 'completed', rawInput, content = [] } = call;
  const changes = content.flatMap((part): FileEdit[] => {
    const diff = diffSchema.safeParse(part).data;
    if (!diff) return [];
    const { path, oldText, newText } = diff;
    return [
      {
        path: pathIn(folder, path),
        status: oldText ? 'modified' : 'added',
        patch: patchOf(oldText ?? '', newText),
      },
    ];
  });
  const said = content.flatMap((part) =>
    isFields(part.content) ? (textIn(part.content.text) ?? []) : [],
  );
  const command = isFields(rawInput) ? textIn(rawInput.CommandLine) : null;
  return stepItem({
    id,
    title: kind === 'edit' && changes[0] ? `Edit ${changes[0].path}` : title,
    state: states[status] ?? 'done',
    input: changes.length > 0 ? null : (command ?? written(rawInput)),
    output: said.join('\n'),
    changes,
  });
}
