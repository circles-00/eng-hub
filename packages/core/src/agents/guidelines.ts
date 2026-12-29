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

const branchSteps = (
  commit: string,
) => `- Read \`AGENTS.md\` (and \`CLAUDE.md\` if present) before changing code, and follow its rules strictly.
- Read the code around each comment first. If a comment is wrong, or you can't tell what it wants, say so instead of changing code for it.
- Change only what the comments need, and run the checks and tests for it.
- Stay on this branch. Add new commits, and never rebase, amend or rewrite those that are there.
- Before you finish, review your diff and remove unnecessary or redundant code comments.
- ${commit}
- Do not answer the comments on GitHub or GitLab. End with one line for each: what you did, or why nothing.`;

const branchCommitOnly = branchSteps(
  'Commit locally with clear messages once the checks pass. Do not push.',
);

/** For the branch of a change that is open already. */
const branchGuidelines: AgentGuidelines = {
  plan: `How to work, analysing only:
- Read \`AGENTS.md\` (and \`CLAUDE.md\` if present) and the code that the comments are about.
- Do not edit files or commit anything yet.
- For each comment, say whether it is right, what you would change and what that could break. Be concise.

If I ask you to do the work after that:
${branchCommitOnly}`,
  work: {
    commit_only: work(branchCommitOnly),
    pr_on_approve: work(
      branchSteps(
        'Commit locally once the checks pass, and ask for my approval before you push this branch. It has its pull or merge request already, so never open another.',
      ),
    ),
    auto_pr: work(
      branchSteps(
        'Commit once the checks pass, and push this branch, never with force. It has its pull or merge request already, so never open another.',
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

const standingBranchRules: Record<AgentPrPolicy, string> = {
  commit_only: 'only commit locally, on this branch. Do not push.',
  pr_on_approve:
    'commit locally, on this branch, and ask the user for approval before you push it. Never open a pull or merge request.',
  auto_pr:
    'once the work is done and its checks pass, commit and push this branch, never with force. The user chose this. Never open a pull or merge request.',
};

/** What an agent is told every time it starts, outside of its conversation. */
export function standingRuleFor({ source, prPolicy, prompt }: StoredAgent): string | null {
  // These have rules and limits of their own.
  if (source.kind === 'conflicts') return null;
  // Those that were started before this was kept have the choice only in their prompt.
  const chosen =
    prPolicy ??
    agentPrPolicySchema.options.find((each) => prompt.endsWith(guidelines.work[each])) ??
    'commit_only';
  const rules = source.kind === 'comments' ? standingBranchRules : standingRules;
  return `When you change code: ${rules[chosen]}`;
}

/** Fixing findings, conflicts and machines comes with rules of its own. */
export function guidelinesFor({ kind }: AgentSource): AgentGuidelines | null {
  if (kind === 'comments') return branchGuidelines;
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
  ...[guidelines, branchGuidelines]
    .flatMap(({ plan, work: each }) => [plan, ...Object.values(each)])
    .map(({ length }) => length),
);
