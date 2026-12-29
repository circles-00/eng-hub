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

## Where this stands

Written on 2026-12-29 for whoever goes on with it. Branch `task/S21-fix-comments`, worktree `.claude/worktrees/s21-fix-comments`. Everything is committed. The code is complete as far as its builder knows; what is left is checking.

| Part | State | Main files |
| --- | --- | --- |
| 1 Unresolved comments | Done | `packages/core/src/reviews/unresolved.ts`, `feedback.ts`, `open-change.ts`; `packages/forge/src/{github,gitlab}/`; `docs/decisions/0025-unresolved-comments.md` |
| 2 Lists | Done | `apps/web/src/reviews/{change-labels,change-list,arrange,reviews-page}`; `ExternalIconLink` in `packages/ui/src/icon-button.tsx` |
| 3 Review page | Done | `apps/web/src/review/{unresolved-comments,thread-actions,use-remarks,notes}` |
| 4 Fix with AI in the branch | Done, but see "Not checked" | `packages/core/src/agents/{branch-fixes,change-branch,propose-comment-fix,agents}.ts`; `packages/machines/src/branches.ts`; `apps/web/src/agents/{start-agent-dialog,fix-comments,branch-place}.tsx`; `apps/web/src/review/{fix-section,comment-fix-section}.tsx`; `apps/web/src/day/today-rows.tsx` |
| 5 Sidebar | Partly: built, not all of it looked at | `packages/ui/src/{app-shell,menu}.module.css` |
| Done when | Partly: see below | `docs/guide/daily-use.md` is written |

**Missing in part 5.** Looked at on a screenshot in all six colours, wide sidebar, light: rest, selected and hovered, another item hovered, the Settings arrow hovered; focus in graphite only. Not looked at: pressed, the narrow sidebar's hover, the phone's More menu, dark. `e2e/workspaces.e2e.ts` tests the hover colours of the wide sidebar and that the menu's current item reacts.

Nothing is known to be broken.

### Tests

Seen to pass:

- `374dfbe` (the approved label alone, in `build` already): lint, types, deps, 750 unit and contract tests, browser tests `approved` and `reviews`.
- `c8d8cb7`: `apps/hub/src/workspaces/isolation.test.ts` (138).
- The tree of `6abf4bc`: lint, types, deps; 827 of 828 unit and contract tests (core reviews, agents, day and settings-and-calendars; forge, testing, ui, web, and machines `branches` with real git). The one failure was a fixture in `settings-and-calendars.test.ts` without `answeredAt`. It is fixed in `796ca86`, where that file passes.
- `6abf4bc`: 168 browser tests at three sizes: `reviews`, `review`, `conflict-files`, `settings-agents-today`, `comments`, `approved`, `workspaces`, `gallery`.
- `796ca86` (differs from `6abf4bc` by that fixture and one comment): 135 browser tests: `agents`, `day`, `ai-review`; the hub's other tests in `workspaces/`, and `app`, `main`, `outside-session`, `mcp-endpoint`, `agent-sockets`.

Not checked:

- **`apps/hub/src/agents-on-machine.test.ts` never finished.** It was stopped after 80 s, 165 s and about 3.5 min, while the machine was busy with other work. It printed no failure and no pass. It covers starting agents, which part 4 changed.
- The isolation test after `c8d8cb7`; `ai-review-on-machine`, `project-library-on-machine` and the rest of the hub's tests; the rest of core, db, diff, machines, agent-runtime; the other browser tests; `bun run check` as one command.
- Real GitHub or GitLab, and a real agent. Everything ran against stand-ins.

### Decisions

- **The author's date of a commit** decides whether it is newer than a comment, as a rebase keeps it. `amend` keeps it too, so a fix put into an older commit does not answer a comment; "Mark as handled" does. More in decision 0025.
- The unit is the thread, not the comment: one count for a thread, waiting as long as the last word of somebody else in it is not answered.
- GitHub has no resolved state for comments on the whole change, only for threads on lines.
- An agent that is on the branch already gets the comments instead of a second one being started.
- "Approved" has a soft green background, though `DESIGN.md` keeps soft backgrounds for what the user must act on, because the user asked to see it at a glance. "Partly approved" means that more approvals are needed.
- The text link "Open on GitHub" moved from the overview to an icon in the header of the change.
- The list says "4 unresolved" and not "4 unresolved comments", as titles had no room at 820 px. From there up, labels go below each other.

### Traps

- `StoredDetail` has `answeredAt`: a fixture without it silently means "nothing is unresolved".
- `markHandled` must also change `change.unresolvedComments` in the cache, or the header keeps the old count (`use-remarks.ts`).
- `agents-on-machine.test.ts` leaves its engine, sshd and stand-in tools running when it is cut off. Give it 10 minutes or more. When cleaning up, stop only processes whose home is the `/tmp/eng-net-*` folder of that same run, never a `default` session.
- After changing the web app, run `bun run build` before browser tests, and `bun run --filter @eng/ui build:gallery` before `gallery`.
- `afb2a97` is a half-finished commit in the middle of the history.

### Next steps

1. Run `agents-on-machine.test.ts` to its end, then `isolation.test.ts` and the other hub tests that were not run.
2. Look at the rest of part 5: pressed, narrow sidebar, the phone's menu, dark.
3. Run `bun run check`, merge into `build`, then try it on one real change on each forge, reading first and with "Commit locally" for the agent.
