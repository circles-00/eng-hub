import { type DefaultRuleName, defaultRuleNames, type LibraryItemDetail } from '@eng/contracts';
import type { Clock } from '../ports/clock';
import type { WorkspaceContext } from '../ports/workspace-context';
import type { Result } from '../result';
import { addItem, itemsInUse, type Library, textFile, workspaceLibrary } from './items';

const reviewRules = `Rules for AI reviews of pull requests and merge requests.

- Review the whole change at its head commit, not one commit at a time.
- Check every finding against the actual code in the checkout. Drop anything you can't confirm.
- Base findings only on the diff and the code. Never repeat, rephrase or build on existing comments. Drop a finding that a comment already covers, resolved or not, even on another line or in other words. If you are unsure, keep it and name the comment it may repeat.
- Put each finding on an exact line and say it in one sentence, as short as possible.
- Give each finding one severity:
  - critical: bugs, regressions, security problems and anything that must stop the merge
  - not blocking: real improvements that should not stop the merge
  - nit: style, naming and minor cleanups
- Look at the structure, patterns and conventions around the change before you call something wrong.
`;

const conflictRules = `Rules for fixing merge conflicts in a pull request or merge request.

Where to work
- Work on the pull request's own branch. Never make a different branch for the fix.
- If a worktree or checkout already has that branch, work there. Otherwise make a new worktree on that same branch.
- Bring the branch up to date with its remote first. If it has uncommitted work, or has diverged from the remote, stop and say so. Never discard, stash or overwrite someone's work.
- Merge the target branch into it. Don't rebase, and don't rewrite commits that exist.

How to solve each conflict
- First find out what each side was trying to do: read the code around it, the commits that changed it and the description of the pull request.
- Keep the intent of both sides. Never take one side only to make the conflict go away.
- If both can't be kept, or you can't tell what is right, stop and ask. Explain the choice and what each option loses.
- Look beyond the conflict markers: a clean merge can still break code, such as a renamed function that new code still calls.
- Generate lock files and other generated files again with the project's own tool. Don't edit them by hand.
- Change only what the conflicts need. No other fixes, refactoring or formatting.

Before you commit
- Read the project's AGENTS.md, CLAUDE.md and similar files, including those in the folders you changed, and check that the result follows them.
- Make sure no conflict markers are left, and run the project's type check, lint and the unit tests for what you touched. Report what fails and whether it failed before the merge.
- Never run integration or database tests against a shared or local development database, cache, queue or external service. Before running any test that connects to a database or service, check its config and fixtures to verify it uses an isolated throwaway database, port or mock. If a test could touch a local dev database or you cannot verify isolation, skip it and say so in your summary.
- Commit the merge locally. Never push, and never change anything on GitHub or GitLab.

When you are done, write a summary
- For each conflict: the file, what each side had changed, how you solved it and why.
- What else you had to change because of the merge.
- Which checks you ran and their results.
- Anything the user should look at closely, and that the commit is local and still has to be pushed.
`;

/** The user's own habits, which each workspace can change. */
const texts: Record<DefaultRuleName, string> = { review: reviewRules, conflicts: conflictRules };

export const defaultRuleText = (name: DefaultRuleName) => texts[name];

/** Those that neither the project nor its workspace has a rule of its own for. */
export function defaultRules(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
) {
  const own = itemsInUse(workspace, shared, projectId).filter(({ kind }) => kind === 'rule');
  return defaultRuleNames
    .filter((wanted) => !own.some(({ name }) => name === wanted))
    .map((name) => ({ name, text: texts[name] }));
}

/** Null when there is another in its place, which reaches every tool with its other rules. */
export function defaultRule(
  workspace: WorkspaceContext,
  shared: Library,
  projectId: string | null,
  wanted: DefaultRuleName,
): string | null {
  return (
    defaultRules(workspace, shared, projectId).find(({ name }) => name === wanted)?.text ?? null
  );
}

export function changeDefaultRule(
  workspace: WorkspaceContext,
  clock: Clock,
  name: DefaultRuleName,
): Result<LibraryItemDetail> {
  return addItem(workspaceLibrary(workspace), clock, {
    kind: 'rule',
    name,
    files: [textFile(`${name}.md`, texts[name])],
  });
}
