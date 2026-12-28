import {
  type FoundTool,
  type Machine,
  type ModelChoice,
  type Reviewer,
  type ReviewModel,
  type ReviewSettings,
  type ReviewTool,
  reviewerSchema,
  reviewToolNames,
  reviewToolSchema,
} from '@eng/contracts';

export const allReviewTools: readonly ReviewTool[] = reviewToolSchema.options;

export const emptyChoice: ModelChoice = { model: null, effort: null };

export function choiceForTool(settings: ReviewSettings, tool: ReviewTool): ModelChoice {
  return settings.choices[tool] ?? emptyChoice;
}

const effortLabels: Readonly<Record<string, string>> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

export function formatEffort(effort: string): string {
  return effortLabels[effort] ?? `${effort.charAt(0).toUpperCase()}${effort.slice(1)}`;
}

/** Validates a typed model name. Empty means the tool's own default and is valid. */
export function validateModelInput(raw: string): { value: string | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null };
  const parsed = reviewerSchema.shape.model.safeParse(trimmed);
  if (parsed.success) return { value: parsed.data };
  return {
    value: null,
    error: parsed.error.issues[0]?.message ?? 'This is not the name of a model.',
  };
}

export function findToolOnMachine(machine: Machine, tool: ReviewTool): FoundTool | undefined {
  return machine.tools?.found.find((item) => item.tool === tool);
}

export function usableToolsOn(machine: Machine): FoundTool[] {
  return machine.tools?.found.filter((item) => item.canReview) ?? [];
}

export type MachineToolStatus =
  | { kind: 'unchecked' }
  | { kind: 'ready'; warning: string | null }
  | { kind: 'unavailable'; reason: string };

/** Whether `tool` can run an AI review on `machine`, and why not if it cannot. */
export function machineToolStatus(machine: Machine, tool: ReviewTool): MachineToolStatus {
  if (!machine.tools) return { kind: 'unchecked' };
  const found = findToolOnMachine(machine, tool);
  if (found?.canReview) return { kind: 'ready', warning: found.problem };
  return {
    kind: 'unavailable',
    reason: found?.problem ?? `${reviewToolNames[tool]} is not installed on ${machine.device}.`,
  };
}

/** Available effort levels for the chosen model (or any model of the tool when using a custom name). */
export function effortsForModel(
  models: readonly ReviewModel[],
  model: string | null,
  isCustom: boolean,
): string[] {
  if (!isCustom && model !== null) {
    const matched = models.find((item) => item.id === model);
    if (matched) return matched.efforts;
  }
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const item of models) {
    for (const effort of item.efforts) {
      if (seen.has(effort)) continue;
      seen.add(effort);
      combined.push(effort);
    }
  }
  return combined;
}

/** Picks the best machine to read a tool's models from in Settings. */
export function pickModelMachine(
  machines: readonly Machine[],
  tool: ReviewTool,
): Machine | undefined {
  const online = machines.filter((machine) => machine.online !== false);
  const pool = online.length > 0 ? online : machines;
  return (
    pool.find((machine) => findToolOnMachine(machine, tool)?.canReview) ??
    pool.find((machine) => findToolOnMachine(machine, tool)?.path !== null) ??
    pool[0]
  );
}

/** Formats a reviewer concisely as plain text (for labels, notices and summaries). */
export function formatReviewerText({
  tool,
  model,
  effort,
}: Pick<Reviewer, 'tool' | 'model' | 'effort'>): string {
  const parts = [reviewToolNames[tool]];
  if (model) parts.push(model);
  if (effort) parts.push(`${formatEffort(effort).toLowerCase()} effort`);
  return parts.join(' · ');
}

/** Cleans settings choices by removing entries where both model and effort are left to the tool. */
export function cleanReviewSettings(settings: ReviewSettings): ReviewSettings {
  const choices: ReviewSettings['choices'] = {};
  for (const tool of allReviewTools) {
    const choice = settings.choices[tool];
    if (choice && (choice.model !== null || choice.effort !== null)) {
      choices[tool] = { model: choice.model, effort: choice.effort };
    }
  }
  return { tool: settings.tool, choices };
}
