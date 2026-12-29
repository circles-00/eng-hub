# S17: fix conflicts with AI

Asked for by the user on 2026-12-28.

## What it does
- A **Fix conflicts** button beside the red "Conflicts" label, on each such row of the reviews list and in the opened change. Nowhere when there is no conflict.
- It opens the same start dialog as "Fix this": machine, tool, model and mode, and a prompt that can be edited first. The agent then runs like any other and is linked from the change.
- The hub finds where the branch is: an existing worktree or checkout with that branch, otherwise a new worktree on that same branch. Uncommitted or diverged work there stops it before an agent starts, with the reason in plain words. The dialog says which folder it will use.
- While an agent is at it, the button shows that and leads to the agent. No second one starts for the same change.
- At the end the change shows the agent's summary: each conflict, what both sides had changed, how and why it was solved, checks run, and that the commit is local and must be pushed. The label goes away by itself once it is pushed.
- Without a linked checkout or a machine, the button says what is missing and leads there.
- Removing such an agent never removes a branch, checkout or worktree that existed before.

## Rules
They work like the `review` rule (`packages/core/src/reviews/review-rules.ts`): built in, listed on "Rules and skills" with a way to view and change them, and replaced by a workspace's own rule named `conflicts`. The dialog links to them. The default text:

```md
Rules for fixing merge conflicts in a pull request or merge request.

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
```
