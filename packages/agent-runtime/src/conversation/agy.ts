import type {
  BackgroundShell,
  ConversationItem,
  SessionDetails,
  SubagentSummary,
} from '@eng/contracts';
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

const toolCallFields = {
  toolCallId: z.string(),
  title: z.string().optional(),
  kind: z.string().optional(),
  status: z.string().optional(),
  rawInput: z.unknown().optional(),
  rawOutput: z.unknown().optional(),
  content: z.array(z.looseObject({ type: z.string() })).optional(),
};

const updateSchema = z.discriminatedUnion('sessionUpdate', [
  chunkSchema.extend({ sessionUpdate: z.literal('user_message_chunk') }),
  chunkSchema.extend({ sessionUpdate: z.literal('agent_message_chunk') }),
  z.object({
    sessionUpdate: z.literal('tool_call'),
    ...toolCallFields,
    title: z.string(),
  }),
  z.object({
    sessionUpdate: z.literal('tool_call_update'),
    ...toolCallFields,
  }),
  z.object({
    sessionUpdate: z.literal('plan'),
    entries: z.array(z.object({ content: z.string(), status: z.string() })),
  }),
  z.object({
    sessionUpdate: z.literal('usage_update'),
    inputTokens: z.number().optional(),
    outputTokens: z.number().optional(),
    cachedTokens: z.number().optional(),
    contextUsed: z.number().optional(),
    contextWindow: z.number().optional(),
    model: z.string().optional(),
    durationMs: z.number().optional(),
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
  return readAgyUpdates(updates, folder, isBusy).items;
}

/** Reads both conversation items and live session details from `agy` ACP updates. */
export function readAgyUpdates(
  updates: readonly unknown[],
  folder: string,
  isBusy: boolean,
): { items: ConversationItem[]; details: SessionDetails } {
  const items: ConversationItem[] = [];
  const shells = new Map<string, BackgroundShell>();
  const subagents = new Map<string, SubagentSummary>();
  let model: string | null = null;
  let lastTurnMs: number | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let hasTokens = false;
  let contextUsed: number | null = null;
  let contextLimit: number | null = null;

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
    } else if (update.sessionUpdate === 'usage_update') {
      if (update.model) model = update.model;
      if (typeof update.durationMs === 'number' && update.durationMs >= 0) {
        lastTurnMs = Math.round(update.durationMs);
      }
      if (typeof update.inputTokens === 'number' || typeof update.outputTokens === 'number') {
        hasTokens = true;
        inputTokens = Math.max(0, Math.round(update.inputTokens ?? inputTokens));
        outputTokens = Math.max(0, Math.round(update.outputTokens ?? outputTokens));
        cachedTokens = Math.max(0, Math.round(update.cachedTokens ?? cachedTokens));
      }
      if (typeof update.contextUsed === 'number' && update.contextUsed >= 0) {
        contextUsed = Math.round(update.contextUsed);
      }
      if (typeof update.contextWindow === 'number' && update.contextWindow > 0) {
        contextLimit = Math.round(update.contextWindow);
      }
    } else if (update.sessionUpdate === 'tool_call') {
      const step = describeStep(update, folder);
      items.push(step);
      trackToolCall(update, step, shells, subagents);
    } else if (update.sessionUpdate === 'tool_call_update') {
      const existingIndex = items.findIndex(
        (item) => item.kind === 'step' && item.id === update.toolCallId,
      );
      const existing = existingIndex >= 0 ? items[existingIndex] : undefined;
      if (existing?.kind === 'step') {
        const merged = describeStep(
          {
            ...update,
            sessionUpdate: 'tool_call',
            title: update.title ?? existing.title,
          },
          folder,
        );
        items[existingIndex] = {
          ...existing,
          state: update.status ? merged.state : existing.state,
          output: merged.output ?? existing.output,
          changes: merged.changes.length > 0 ? merged.changes : existing.changes,
        };
        trackToolCall(
          { ...update, sessionUpdate: 'tool_call', title: update.title ?? existing.title },
          items[existingIndex] as Step,
          shells,
          subagents,
        );
      }
    } else {
      const { content, messageId, sessionUpdate } = update;
      const text = content.text ?? `[${content.type}]`;
      const kind = sessionUpdate === 'user_message_chunk' ? 'prompt' : 'answer';
      const id = `${kind}/${messageId ?? items.length}`;
      const last = items.at(-1);
      if (last?.id === id && last.kind === kind) last.text += text;
      else items.push(kind === 'prompt' ? promptItem(id, text) : answerItem(id, text));
    }
  }

  const finalItems = isBusy
    ? (() => {
        const settled = items.findLastIndex(
          (item) => item.kind !== 'step' || item.state !== 'failed',
        );
        return items.map((item, index) =>
          index > settled && item.kind === 'step'
            ? { ...item, state: 'running' as const, output: null }
            : item,
        );
      })()
    : items;

  return {
    items: finalItems,
    details: {
      shells: [...shells.values()],
      subagents: [...subagents.values()],
      telemetry: {
        turnStartedAt: null,
        lastTurnMs,
        model,
        tokens: hasTokens
          ? {
              input: inputTokens,
              output: outputTokens,
              cached: cachedTokens > 0 ? cachedTokens : null,
            }
          : null,
        context: contextUsed !== null ? { used: contextUsed, limit: contextLimit } : null,
      },
    },
  };
}

type ToolCall = z.infer<typeof updateSchema> & { sessionUpdate: 'tool_call' };

function trackToolCall(
  call: ToolCall,
  step: Step,
  shells: Map<string, BackgroundShell>,
  subagents: Map<string, SubagentSummary>,
) {
  const input = isFields(call.rawInput) ? call.rawInput : {};
  const output = isFields(call.rawOutput) ? call.rawOutput : {};
  const command = textIn(input.CommandLine) ?? textIn(input.command);
  const isBg =
    input.IsDaemon === true ||
    input.run_in_background === true ||
    input.background === true ||
    textIn(output.taskId) !== null ||
    textIn(output.backgroundTaskId) !== null;

  if (command && isBg) {
    const id = textIn(output.taskId) ?? textIn(output.backgroundTaskId) ?? call.toolCallId;
    const prev = shells.get(id);
    shells.set(id, {
      id,
      command,
      description: textIn(input.toolSummary) ?? prev?.description ?? null,
      state: step.state === 'running' ? 'running' : step.state === 'failed' ? 'failed' : 'done',
      exitCode:
        typeof output.exitCode === 'number'
          ? Math.trunc(output.exitCode)
          : (prev?.exitCode ?? null),
      startedAt: prev?.startedAt ?? null,
      endedAt: prev?.endedAt ?? null,
      durationMs: prev?.durationMs ?? null,
      output: step.output ?? prev?.output ?? null,
      hasLiveOutput: false,
      canStop: false,
    });
    return;
  }

  const isSubagent =
    call.title.toLowerCase().includes('subagent') ||
    (textIn(input.Role) !== null && textIn(input.Prompt) !== null);
  if (isSubagent) {
    const prev = subagents.get(call.toolCallId);
    subagents.set(call.toolCallId, {
      id: call.toolCallId,
      title: textIn(input.Role) ?? call.title,
      role: textIn(input.TypeName) ?? prev?.role ?? null,
      prompt: textIn(input.Prompt) ?? prev?.prompt ?? null,
      state: step.state === 'running' ? 'working' : step.state === 'failed' ? 'failed' : 'done',
      startedAt: prev?.startedAt ?? null,
      endedAt: prev?.endedAt ?? null,
      durationMs: prev?.durationMs ?? null,
      stepCount: prev?.stepCount ?? 0,
      recentSteps: prev?.recentSteps ?? [],
      result: step.output ?? prev?.result ?? null,
      hasConversation: false,
    });
  }
}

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
