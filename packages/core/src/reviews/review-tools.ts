import {
  type FoundTool,
  type Machine,
  type MachineTools,
  type Reviewer,
  type ReviewModel,
  type ReviewSettings,
  type ReviewTool,
  reviewToolNames,
} from '@eng/contracts';
import { placeOnMachine } from '../machines/machines';
import { machineProblemText, noSuchMachine, refusedByMachine } from '../machines/problems';
import type { Clock } from '../ports/clock';
import type { StoredMachine } from '../ports/records';
import type { ReviewTools } from '../ports/review-engine';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

const settingsId = 'settings';

export interface ReviewToolServices {
  reviewTools: ReviewTools;
  clock: Clock;
}

export function readReviewSettings({ reviewSettings }: WorkspaceContext): ReviewSettings {
  const stored = reviewSettings.find(settingsId);
  return stored ? { tool: stored.tool, choices: stored.choices } : { tool: 'claude', choices: {} };
}

export function saveReviewSettings(
  workspace: WorkspaceContext,
  settings: ReviewSettings,
): Result<ReviewSettings> {
  workspace.atomically(() => {
    workspace.reviewSettings.save({ ...settings, id: settingsId });
    workspace.audit.record('review_settings_changed', reviewToolNames[settings.tool]);
  });
  return done(settings);
}

/** Looks which tools a machine has, and remembers it. */
export async function findReviewTools(
  workspace: WorkspaceContext,
  { reviewTools, clock }: ReviewToolServices,
  machineId: Machine['id'],
): Promise<Result<MachineTools>> {
  const machine = workspace.machines.find(machineId);
  if (!machine) return noSuchMachine();
  const { claudeFolder } = placeOnMachine(workspace, machine);
  const found = await reviewTools.find(machine, { claudeFolder });
  if (!found.ok) return refusedByMachine(found.problem, machine);
  // It may have been removed or changed meanwhile.
  const now = workspace.machines.find(machineId);
  if (!now) return noSuchMachine();
  const tools = { at: clock.now().toISOString(), found: found.value };
  workspace.machines.save({ ...now, tools });
  return done(tools);
}

export async function listReviewModels(
  workspace: WorkspaceContext,
  { reviewTools }: ReviewToolServices,
  machineId: string,
  tool: ReviewTool,
): Promise<Result<{ models: ReviewModel[] }>> {
  const machine = workspace.machines.find(machineId);
  if (!machine) return noSuchMachine();
  const listed = await reviewTools.models(machine, tool);
  if (listed.ok) return done({ models: listed.value });
  const { problem } = listed;
  if (problem.kind === 'machine') {
    return refused('unavailable', machineProblemText(problem.problem, machine));
  }
  return refused(
    'unavailable',
    problem.kind === 'cancelled' ? 'This was stopped.' : problem.message,
  );
}

/** Why this machine can't review with this tool, as far as the hub knows. */
export function whyNotHere(
  { device, tools }: Pick<StoredMachine, 'device' | 'tools'>,
  { tool }: Pick<Reviewer, 'tool'>,
): string | null {
  if (!tools) return null;
  const found: FoundTool | undefined = tools.found.find((candidate) => candidate.tool === tool);
  if (found?.canReview) return null;
  return found?.problem ?? `${reviewToolNames[tool]} is not installed on ${device}.`;
}
