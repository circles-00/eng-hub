# S8: the final round

## Part 1: leftovers and guides

**Branch:** `task/S8-leftovers`, in `.claude/worktrees/s8-leftovers`. Details of each point are under "Later" in `docs/PROGRESS.md`. Check first that a point still holds, because several are old. No new features, no database migration.

**Agy's area is off limits.** A session of the user's `agy` changes the settings pages, the navigation on the left, tool detection (`packages/review-tools`), the start agent dialog and the horizontal scroll on the review page. Its worktree is `.claude/worktrees/agy-settings-agents`: read `git status` there, never write. If a point needs a file that it has changed, leave the point and list it.

### What the user can notice

1. Switching the workspace on a page of one item (a review, ticket, agent or machine) opens the list of that kind in the other workspace, and not a page that isn't found.
2. Opening the app leads to Today, or to Connections while nothing is connected yet.
3. Going back to the workspace's version of a rule, and deleting an item of the workspace, say so when it changed in the meantime, and lose nothing without a word (`DESIGN.md` on confirmations).
4. An error in the dialog of a long rule is in sight.
5. The machine page doesn't say "Changed here since they were sent" for a copy that nothing uses any more.
6. Files without lines don't say "Changed since you looked" when they didn't change.
7. A notice never covers a button of the page that can't be scrolled free, at any width.
8. An agent for a change from a fork gets its code: use the ref of the pull or merge request when the commit can't be fetched. Local fakes only.

### Safe and sound

9. An export contains the review settings (WS-6). An import with hostile IDs or paths, and removing a project while its review or agent runs, are tested, and fixed where they fail.
10. A locked database doesn't freeze the hub for all, and the message is clear.
11. Names of workspaces, projects and connections go through `plainLine`. A request without a body gets a clear message.
12. Shared-library edits are in the audit log.
13. `HEAD` gives the right length, `check-references.ts` gives the right advice, `useTerminalLink` disconnects while the terminal isn't shown.
14. The two browser tests that depend on speed don't any more. Don't raise limits to get there, and don't weaken what they prove.
15. Files of a removed project: remove them from the machine if that is safe and an existing action covers it, otherwise say in the removal dialog that they stay.

### Guides (SY-9)

In `docs/guide/`, short, for the user: setup with Docker Compose and without, Tailscale and its HTTPS certificates, phone, daily use, connecting a terminal over MCP, backup and restore, moving to another computer, and what to do when something fails. Follow the setup guide from scratch in a clean container, with fakes in place of real accounts, and correct what doesn't work. If Docker can't be used here, say so. `README.md` leads to them. Settings that agy is changing are described after it is merged: mark the places.

## Part 2: final audit

After agy's work is merged: all checks and browser tests, failure drills (SY-7), accessibility, speed and size, security, and a fresh verifier who starts from a clean clone and checks every criterion.
