import type { AgentGuidelines, AgentPrPolicy, AgentSource, AgentWorkMode } from '@eng/contracts';

const analyse = `How to work, analysing only:
- Read \`AGENTS.md\` (and \`CLAUDE.md\` if present) and the files this is about.
- Do not edit files or commit anything yet.
- Help me understand it: the goal, the files and flows involved, the risks and edge cases that are not obvious, and a short plan step by step.
- Be concise. Only what is important, without filler.`;

const work = (commit: string) => `How to work:
- Read \`AGENTS.md\` (and \`CLAUDE.md\` if present) before changing code, and follow its rules strictly.
- Implement it cleanly, and run the checks and tests for it.
- Before you finish, review your diff and remove unnecessary or redundant code comments. Keep only those that explain a reason nobody would see.
- ${commit}`;

const guidelines: AgentGuidelines = {
  plan: analyse,
  work: {
    commit_only: work(
      'Commit locally with a clear message once the checks pass. Do not push, and do not open a pull or merge request.',
    ),
    pr_on_approve: work(
      'Commit locally once the checks pass. Ask for my approval before you push or open a pull or merge request.',
    ),
    auto_pr: work(
      'Commit once the checks pass, push the branch, and open a pull or merge request. Link the ticket in it if there is one.',
    ),
  },
};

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
