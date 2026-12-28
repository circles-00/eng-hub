import type { ConversationItem } from '@eng/contracts';
import { z } from 'zod';
import {
  answerItem,
  type Fields,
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

const itemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('userMessage'),
    id: z.string(),
    content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })),
  }),
  z.object({ type: z.literal('agentMessage'), id: z.string(), text: z.string() }),
  z.object({ type: z.literal('plan'), id: z.string(), text: z.string() }),
  z.object({
    type: z.literal('commandExecution'),
    id: z.string(),
    command: z.string(),
    commandActions: z.array(z.looseObject({ command: z.string().optional() })).optional(),
    aggregatedOutput: z.string().nullish(),
    status: z.string(),
  }),
  z.object({
    type: z.literal('fileChange'),
    id: z.string(),
    status: z.string(),
    changes: z.array(
      z.object({ path: z.string(), kind: z.object({ type: z.string() }), diff: z.string() }),
    ),
  }),
  z.object({
    type: z.literal('mcpToolCall'),
    id: z.string(),
    server: z.string(),
    tool: z.string(),
    status: z.string(),
    arguments: z.unknown().optional(),
    result: z.unknown().optional(),
  }),
  z.object({ type: z.literal('webSearch'), id: z.string(), query: z.string() }),
  z.object({ type: z.literal('contextCompaction'), id: z.string() }),
]);

/** Items that say nothing to the user, or that come with others. */
const silent = new Set(['reasoning', 'hookPrompt']);

export const turnSchema = z.object({
  id: z.string(),
  status: z.string(),
  error: z.object({ message: z.string() }).nullish(),
  items: z.array(z.unknown()),
});

export type Turn = z.infer<typeof turnSchema>;

const inShell = /^(?:\S*\/)?(?:ba|z)?sh -lc (['"]?)([\s\S]*)\1$/;

const states: Record<string, Step['state']> = {
  inProgress: 'running',
  completed: 'done',
  failed: 'failed',
  declined: 'failed',
};
const stateOf = (status: string) => states[status] ?? 'done';

/**
 * Turns the turns that Codex tells into what a page shows. It calls one interrupted that another
 * of its processes is still at, which `isUnderWay` tells apart.
 */
export function itemsOfTurn(turn: Turn, folder: string, isUnderWay = false) {
  const { id, error, items } = turn;
  const status = isUnderWay && turn.status === 'interrupted' ? 'inProgress' : turn.status;
  const shown = items.flatMap((item, index) => {
    const isAskedAgain = isBlocked(item) && items.slice(index + 1).some(runsSame(item));
    if (isAskedAgain) return [];
    const isAsking = isBlocked(item) && status === 'inProgress' && index === items.length - 1;
    return describe(isAsking ? { ...item, status, aggregatedOutput: null } : item, folder);
  });
  const text = error?.message ?? (status === 'interrupted' ? 'You stopped it here.' : undefined);
  if (text) shown.push({ id: `${id}/end`, kind: 'note', text });
  return shown;
}

/** The sandbox refused it. Codex then asks for it, and tells it as another step once it runs. */
const isBlocked = (item: unknown): item is Fields =>
  isFields(item) &&
  item.type === 'commandExecution' &&
  item.status === 'failed' &&
  Array.isArray(item.commandActions) &&
  item.commandActions.length === 0;

const runsSame = (blocked: Fields) => (item: unknown) =>
  isFields(item) && item.type === 'commandExecution' && item.command === blocked.command;

function describe(value: unknown, folder: string): ConversationItem[] {
  const parsed = itemSchema.safeParse(value);
  if (!parsed.success) {
    if (!isFields(value)) return [];
    const { id, type, status } = value;
    const name = textIn(type);
    // A kind that is not known here is still a step that the user should know of.
    return name && !silent.has(name)
      ? [
          stepItem({
            id: textIn(id) ?? written(value),
            title: name.replaceAll(/([A-Z])/g, ' $1').toLowerCase(),
            state: stateOf(textIn(status) ?? ''),
            input: written(value),
          }),
        ]
      : [];
  }
  const item = parsed.data;
  const { id } = item;
  switch (item.type) {
    case 'userMessage':
      return [promptItem(id, item.content.map(({ text, type }) => text ?? `[${type}]`).join('\n'))];
    case 'agentMessage':
      return item.text.trim() ? [answerItem(id, item.text)] : [];
    case 'plan':
      return [answerItem(id, item.text)];
    case 'commandExecution': {
      const parts = item.commandActions?.map((action) => action.command ?? '').join(' ');
      const command = parts || item.command.replace(inShell, '$2');
      return [
        stepItem({
          id,
          title: command,
          state: stateOf(item.status),
          input: command,
          output: item.aggregatedOutput,
        }),
      ];
    }
    case 'fileChange': {
      const changes = item.changes.map(({ path, kind, diff }): FileEdit => {
        const shown = pathIn(folder, path);
        if (kind.type === 'add') {
          return { path: shown, status: 'added', patch: patchOf('', diff) };
        }
        if (kind.type === 'delete') {
          return { path: shown, status: 'removed', patch: patchOf(diff, '') };
        }
        const start = diff.indexOf('@@');
        return { path: shown, status: 'modified', patch: start < 0 ? null : diff.slice(start) };
      });
      const title = `Edit ${changes.map(({ path }) => path).join(', ')}`;
      return [stepItem({ id, title, state: stateOf(item.status), changes })];
    }
    case 'mcpToolCall':
      return [
        stepItem({
          id,
          title: `${item.server}: ${item.tool}`,
          state: stateOf(item.status),
          input: written(item.arguments),
          output: written(item.result),
        }),
      ];
    case 'webSearch':
      return [stepItem({ id, title: `Search the web: ${item.query}`, state: 'done' })];
    case 'contextCompaction':
      return [{ id, kind: 'note', text: 'The conversation was shortened here.' }];
  }
}
