import {
  type AgentGuidelines,
  type AgentPrPolicy,
  type AgentSource,
  type AgentWorkMode,
  agentPrPolicySchema,
} from '@eng/contracts';
import type { StoredAgent } from '../ports/records';

const steps = (
  commit: string,
) => `- Read \`AGENTS.md\` (and \`CLAUDE.md\` if present) before changing code, and follow its rules strictly.
- Implement it cleanly, and run the checks and tests for it.
- Before you finish, review your diff and remove unnecessary or redundant code comments. Keep only those that explain a reason nobody would see.
- ${commit}`;

const commitOnly = steps(
  'Commit locally with a clear message once the checks pass. Do not push, and do not open a pull or merge request.',
);

const work = (how: string) => `How to work:\n${how}`;

const analyse = `How to work, analysing only:
- Read \`AGENTS.md\` (and \`CLAUDE.md\` if present) and the files this is about.
- Do not edit files or commit anything yet.
- Help me understand it: the goal, the files and flows involved, the risks and edge cases that are not obvious, and a short plan step by step.
- Be concise. Only what is important, without filler.

If I ask you to do the work after that:
${commitOnly}`;

const guidelines: AgentGuidelines = {
  plan: analyse,
  work: {
    commit_only: work(commitOnly),
    pr_on_approve: work(
      steps(
        'Commit locally once the checks pass. Ask for my approval before you push or open a pull or merge request.',
      ),
    ),
    auto_pr: work(
      steps(
        'Commit once the checks pass, push the branch, and open a pull or merge request. Link the ticket in it if there is one.',
      ),
    ),
  },
};

/** These stay in force when the conversation with the longer ones is cleared. */
const standingRules: Record<AgentPrPolicy, string> = {
  commit_only: 'only commit locally. Do not push, and do not open a pull or merge request.',
  pr_on_approve:
    'commit locally, and ask the user for approval before you push or open a pull or merge request.',
  auto_pr:
    'once the work is done and its checks pass, commit, push the branch, and open a pull or merge request. The user chose this.',
};

/** What an agent is told every time it starts, outside of its conversation. */
export function standingRuleFor({ source, prPolicy, prompt }: StoredAgent): string | null {
  // It works on the branch of a change, with rules and limits of its own.
  if (source.kind === 'conflicts') return null;
  // Those that were started before this was kept have the choice only in their prompt.
  const chosen =
    prPolicy ??
    agentPrPolicySchema.options.find((each) => prompt.endsWith(guidelines.work[each])) ??
    'commit_only';
  return `When you change code: ${standingRules[chosen]}`;
}

/** Fixing findings, conflicts and machines comes with rules of its own. */
export function guidelinesFor({ kind }: AgentSource): AgentGuidelines | null {
  return kind === 'ticket' || kind === 'project' || kind === 'directory' ? guidelines : null;
}

/** What the agent is told on top of the user's own words, or an empty text. */
export function chosenGuidelines(
  source: AgentSource,
  workMode: AgentWorkMode | undefined,
  prPolicy: AgentPrPolicy,
): string {
  const offered = guidelinesFor(source);
  if (!offered || !workMode) return '';
  return workMode === 'plan' ? offered.plan : offered.work[prPolicy];
}

export const longestGuidelines = Math.max(
  ...[analyse, ...Object.values(guidelines.work)].map(({ length }) => length),
);
