import { type LibraryItemDetail, reviewRulesName } from '@eng/contracts';
import { addItem, itemsInUse, type Library, textFile, workspaceLibrary } from '../library/items';
import type { Clock } from '../ports/clock';
import type { WorkspaceContext } from '../ports/workspace-context';
import type { Result } from '../result';

/** The user's own review habits, which each workspace can change. */
const defaultReviewRules = `Rules for AI reviews of pull requests and merge requests.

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

/** Null when the workspace uses its own, which reach every tool with its other rules. */
export function defaultReviewRulesFor(workspace: WorkspaceContext, shared: Library): string | null {
  const hasOwn = itemsInUse(workspace, shared).some(
    ({ kind, name }) => kind === 'rule' && name === reviewRulesName,
  );
  return hasOwn ? null : defaultReviewRules;
}

export function changeReviewRules(
  workspace: WorkspaceContext,
  clock: Clock,
): Result<LibraryItemDetail> {
  return addItem(workspaceLibrary(workspace), clock, {
    kind: 'rule',
    name: reviewRulesName,
    files: [textFile(`${reviewRulesName}.md`, defaultReviewRules)],
  });
}
