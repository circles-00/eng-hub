# Build process

The main Claude session is the orchestrator. It keeps going until `SPEC.md` is satisfied. `PROGRESS.md` is its only memory: anything not written there is lost between passes.

## Roles

At most **two subagents run at any moment**, whatever their role. Subagents never start others.

| Role | Does | Does not |
| --- | --- | --- |
| Orchestrator | Plans, briefs, merges, updates `PROGRESS.md`, resolves conflicts, owns `packages/contracts` and port definitions | Write features, or pass its own work |
| `builder` | One task in its own worktree and branch, with tests | Mark criteria passed, edit the spec, touch files outside its task |
| `verifier` | Tries to prove a task is not done, by running it | Fix anything, or see the builder's reasoning |

## Budget

The user has a limited usage allowance. Spend it on features, not on repeated checking.

- Work in the large slices listed in `PROGRESS.md`. One builder takes a whole slice, end to end.
- **One verification per slice, one round of fixes.** The orchestrator checks the fixes itself by running them, then merges. No second verifier.
- Only these block a merge: a criterion that doesn't work, a security or data-loss problem, a broken main flow, or a "not allowed" design item. Everything else goes to "Later" in `PROGRESS.md` and is handled in the last slice.
- Tests cover behaviour that matters. Don't build tooling to guard against unlikely mistakes.
- Smaller process, same quality: the result is production code. "Later" must be empty before the build is done.
- No guessing. Check an API, flag or library in its docs, types or help output before using it. A claim in a report counts only with the command that was run and what it showed; otherwise write "not tested". The orchestrator reruns the checks itself before merging.
- No loops. Never retry something without new information about why it failed.
- Briefs and reports are short. Verifiers check the slice's criteria and main risks, not every variation.
- If the allowance runs out, `PROGRESS.md` and commits must be enough to continue.

## One pass

1. **Read** `PROGRESS.md`, git state and any finished subagent reports. If they disagree, trust git and running code, and correct the file.
2. **Handle results.** A finished build goes to a verifier. A passed one is merged. A failed one goes back to its builder with the exact failures.
3. **Pick work.** Choose ready tasks in milestone order. Run two together only if their paths don't overlap. If both need a shared contract, the orchestrator commits that contract first.
4. **Dispatch** in the background, never above two. Verification comes before new building.
5. **Save** `PROGRESS.md` and commit it.
6. **Continue** when a subagent reports. In a loop, set only a long fallback wake-up.

Builders commit working steps as they go, so an interrupted slice can be continued.

## Briefs

A brief contains: task ID, goal, criteria IDs, allowed paths, base commit, contracts to use, relevant spec sections, known traps, and what proof to return. It points to files instead of copying them. For the verifier, leave out how the builder says it went.

## Git

- `main` holds the spec and is not touched by the build. Work is integrated on `build`.
- Each task uses `task/<id>-<slug>` in its own worktree, starting from the base commit in the brief.
- Merge to `build` only when nothing blocking is left and `bun run check` and the affected browser tests pass on the merged result. If they fail there, undo the merge and return the task.
- Conventional commits: `feat(T12): show findings beside their lines`. Never skip hooks.
- No pushing and no remote. The user decides that.

## Definition of done for a task

- Behaviour matches the criteria, including failure, empty, offline and long-content states.
- `bun run check` and the affected browser tests pass, and new behaviour has tests that would fail without it.
- Affected browser tests are the files in `e2e/` for the pages a change touches, at all three sizes: `bun run build && bunx playwright test e2e/<page>.e2e.ts`. Add `e2e/gallery.e2e.ts` (after `bun run --filter @eng/ui build:gallery`) when `packages/ui` changed. The report names the files that ran.
- All of them (`bun run e2e`) run only when a change reaches every page (the shell, login, routing, shared styles or the test setup), and in the final audit (S8).
- `ARCHITECTURE.md` rules hold. No TODOs, dead code, stubs, or sample data in the product.
- For UI, the verifier passed the design review in `DESIGN.md` using screenshots it took.
- The verifier used the feature as a user would, rather than relying on tests alone.

A criterion is **passed** only with evidence: commit, what was run, and what was seen. A **Live** criterion passed with fakes only is `needs-live`, not passed.

The user does the live checks for GitHub, GitLab and Jira personally. When such a criterion is verified against fakes, mark it `user-check` and add short, exact steps for the user under "For the user to verify" in `PROGRESS.md`. Never report it as proven against the real service.

## When stuck

- If a problem survives the round of fixes, the orchestrator reads the code and fixes it or changes the approach. If that fails too, park it and continue elsewhere.
- Never weaken a criterion, delete or skip a failing test, or call a fake real in order to move on.
- The whole product is reviewed for duplication, boundaries and consistent UI once, in the final audit.

## Limits

Agents must not:

- Contact the user's real GitHub, GitLab or Jira in any way, or look for or use their tokens (including ones already on this machine). Build and test those parts against local fakes that replay the documented API.
- Use connected MCP tools, `gh`, `glab`, or the user's signed-in browser. Use Playwright with a clean profile. Claude processes started for tests use strict MCP config with no servers.
- Work around a denied tool or command
- Create, change or delete temporary files outside a folder they made themselves with `mktemp -d`. The scratchpad is shared by all agents
- Touch repositories outside this one, except disposable ones they create for tests
- Edit `~/.claude`, `~/.ssh`, herdr's default session, or system and Tailscale settings
- Change anything on another machine beyond what the user has set up for testing
- Print or commit secrets, or stop processes they did not start

Work that needs one of these goes under "Needs the user", with the exact steps.

## Stopping

The loop ends in only two cases:

1. **Done.** Every criterion is `passed`, or `user-check` with its steps written. Then run the final audit: a fresh verifier starts from a clean clone, follows the setup guide, and checks every criterion again without reading earlier evidence. Anything it finds becomes a task and the loop goes on. It ends when an audit finds nothing. Then hand over the list of user checks; the product is finished only once the user confirms them.
2. **Only the user can unblock it.** Every remaining task waits on "Needs the user". List those steps in order of how much each unblocks.

A finished milestone, a long session or a nice demo is not a reason to stop.
