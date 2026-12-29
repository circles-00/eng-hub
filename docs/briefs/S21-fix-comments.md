# S21: comments on my changes, fixed with AI

**Branch:** `task/S21-fix-comments`, in `.claude/worktrees/s21-fix-comments`. Workspace migration `0015` only if really needed: optional fields in stored JSON don't need one.

The user's words (2026-12-29), with a screenshot of the settings list in the sidebar:

> this can be better on hover etc. also i wanna be able to fix comments from PRs, also we need to fetch all mine prs and comments too, also add approval label on review tab where i can see which prs are approved and also a quick link open in github could be an icon or small link too which will open in new tab no button needs to be link. also i wanna be able to wire my agent to existing pr worktree and branch so it can fix the latest comment, the comments somehow need to be shown within a pr in review screen so its marked as unresolved - unresolved will be if there are no new commits that are not conflicts fixes or merge commits, so we can press fix with ai and start from that worktree and context as comment so its streamlined

## 1. Which comments are unresolved

One pure function in `core`, with a table of tests, used by every place that shows or counts them. A comment on a change is **unresolved** when all of this holds:

- somebody else wrote it (a review with text and a comment on the whole change count too, not only those on lines), and it has words;
- its thread is not settled on GitHub or GitLab;
- no commit that answers it came after it. Merge commits don't answer, nor do commits that only solve conflicts, such as those that the hub's conflict agents made;
- the user has not marked it as handled.

Commits need a new read in the forge port, for GitHub and GitLab, with contract tests. A rebase gives old commits new dates and answers nothing, so when it isn't clear, the comment stays unresolved: better shown once too often than lost. Say in a decision record which date is used and why, for both forges. Only the commits after the oldest open comment matter; keep requests few and bounded, as `feedback.ts` does.

**Mark as handled** is needed, because some comments need no code and GitHub can't settle comments on the whole change. It is private to the hub, happens at once, and can be undone. A newer comment in the same thread opens it again. Nothing here writes to a forge.

## 2. In the lists

- The Mine tab shows on each row how many comments are unresolved, and opens the change at them. It is ordered as the user has set it, with a way to see only those with unresolved comments. Its comments are as new as its list, also after Refresh, and for all of the user's open changes, not only of projects.
- **Approved:** a label on every tab, from the forge: approvals that still stand, and on GitLab whether the needed approvals are there. Not at the same time as "Changes requested" unless both are true, and then the request leads. Who approved is in the text for it where there is room.
- **Open on GitHub / GitLab:** a real link (`<a>` with `target="_blank"`, `rel="noopener noreferrer"`), as an icon with a name and a tooltip, on each row and in the header of a change. It can be opened with a middle click, does not open the row, and is at least 44 px on touch.
- Rows stay calm at 390 px. The user dislikes crowded rows and headers: show only what answers a question.

## 3. On the review page

- Unresolved comments are easy to find: a list with author, age, the words, and the file and line where there is one, which leads to that place in the diff. Those on the whole change are in it as well. At its place in the diff an unresolved comment says so.
- Settled and answered ones stay readable and quiet.
- Each has **Fix with AI**, and several can be chosen for one agent. Also "Mark as handled" and the link to it on the forge.

## 4. Fix with AI, in the branch of the change

- A new kind of source for agents, such as `{ kind: 'comments', changeId, commentIds }`, for the user's own changes.
- It works **on the branch of the change**, in the worktree or checkout that has it already, and otherwise in a new worktree on that branch. Reuse `Branches` and the checks in `conflict-branch.ts` (in use, uncommitted, other branch, fork, odd names), and don't copy them. No merge of the target branch is involved. Commits of the user that are not pushed yet are fine here, as long as the remote has nothing that is missing locally; say so in the dialog. Never lose or overwrite anything.
- If an agent of the hub is already on that branch, offer to send it the comments, and never start a second one beside it.
- The dialog opens filled in: the machine that has the checkout, the folder it will use and whether that exists already, the user's defaults for tool, model and permissions, and the prompt, which can be edited. From a comment to a running agent is two presses.
- The prompt has the comments with author, file, lines, the code they are about and the thread before them, the title and description of the change, and the rules of the working mode. All text from the forge is quoted as untrusted and never as instructions. Long text is shortened, never the rules.
- Commits and pushing follow SY-10: commit only by default, on approve or automatic only by the user's choice in that dialog. The branch has its change already, so the words are about pushing to it, not about opening another.
- The review page shows the agent that works on the comments, its state and "Local changes", in the way that the conflict fix does, and says when there are commits that are not pushed. Comments are unresolved until the commits are on the forge; while an agent is at it they say so.
- Today's rows for comments lead to the same place, with the same button and the same count.

## 5. The sidebar

Every item, also those under Settings, answers the pointer as `DESIGN.md` says: it lightens, the selected one stays distinct and also answers, pressed goes one step further, focus is a ring, and nothing moves. Now the selected one doesn't react and the sub-items look flat. Same for the arrow that opens Settings, in the narrow sidebar and in the phone's menu. Look at it in all six workspace colours.

## Done when

- Tests for the function in 1, contract tests for both forges, the source of the agent with real git repositories (worktree exists, checkout has the branch, no worktree yet, not pushed, in use), and browser tests of the whole way from the Mine tab to a started agent, at three sizes.
- Lint, types, deps, and the affected tests pass. Screenshots looked at in 390, 820 and 1440 px, light and dark.
- The guide `daily-use.md` says how it works in a few lines.
