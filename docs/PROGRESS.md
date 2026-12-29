# Progress

Kept by the orchestrator. Rules are in `BUILD.md`.

**State:** building S21. All before it is built and merged; what is left of that needs the user's real accounts and devices.

**Now running:** S21, the user's request of 2026-12-29. **agy continues it, from 2026-12-29 15:30.** Claude has stopped and works on nothing here until the user says so.

**Start here:**
1. Work in `.claude/worktrees/s21-fix-comments`, branch `task/S21-fix-comments`. Not in the main folder, and not in an older worktree.
2. Read `docs/briefs/S21-fix-comments.md` **in that worktree**: the task, the user's own words, and at the end "Where this stands", with what is done, what is missing, what was tested and the next steps.
   Parts 1 to 5 are written (`796ca86`). First of all run `apps/hub/src/agents-on-machine.test.ts` alone, with 10 minutes or more: it covers starting agents, which this changed, and it never finished. Then `apps/hub/src/workspaces/isolation.test.ts`, and look at the sidebar when narrow, pressed, dark and on a phone.
3. Before you merge into `build`, merge `build` into the branch. The approved label (`374dfbe`) is in both already.
4. Finish the brief, run the affected tests, have it checked by somebody other than the builder, fix once, merge into `build`, restart the app (see "The user's app"), and tell the user.

Done of S21 and in the user's app: the label "Approved" / "Partly approved" on every tab of Reviews and in the header of a change. Seen with the user's real pull requests: approvals were read for all of them, without errors.

Most of the rest is written on the branch, but not yet checked by anybody else and not merged: unresolved comments on the user's changes, "Mark as handled", "Fix with AI" in the branch and worktree of the change, the link to GitHub or GitLab, the hover states of the sidebar.

Before that: the final audit found 3 blockers and faults in backups and on a full disk. All are fixed and merged (`c666371`). Left for the user:
- One real agent and one real review with each of Claude, Codex and Antigravity, also planning first and then "implement it" (SK-3, AG-1, AG-3, AG-10, RV-2, RV-6, RV-19). It isn't proven that agy gets the rule about pushing after `/clear`.
- Real GitHub, GitLab and Jira (RV-1, RV-10, RV-15, DY-1), and a real calendar.
- HTTPS in Tailscale, then the phone: install, passkey, one notification (U4, U5; SY-2, SY-3, AG-7).
- The laptop asleep and awake again (MA-6), and finding machines over Tailscale (MA-1).
- In `SPEC.md`: RV-15 says that the list refreshes by itself, but the user asked for a Refresh button; calendars are listed as not in scope, but the user asked for them.

Decided by the user on 2026-12-29: the name `herdr-core` may show in two places, the setup command for a machine and the machine's page when it is missing. Everywhere else it stays hidden.

S8 part 2b (`c666371`), S8 part 2a (`6597f3a`), S20 (`f39894c`), S8 part 1 (`9d0b0b2`), S13 (`7563e64`), S18 part 2 (`225bc39`), S18 part 1 (`9e81c8d`), S19 (`1b40e8b`), S10 (`f155ef9`), S16, S17, S15 and S7 are merged on `build`, and the user's app was restarted with them. The next free workspace migration is `0015`. **Last pass:** 2026-12-29.


## Handover

For whoever continues, with any tool. Read `CLAUDE.md`, `docs/BUILD.md`, `docs/ARCHITECTURE.md` and `docs/DESIGN.md` first: they hold for every tool. Where BUILD.md speaks of subagents and you have none, do the steps yourself, one after the other.

### Rules from the user that are easy to miss

- **Never stop, restart, type into or touch the user's own herdr sessions**, on this computer (session `default`) or on their laptop. Tests use sessions of their own and stop only those.
- Never `git push`, and never use `gh` or `glab`. No contact with the user's real GitHub, GitLab or Jira, and no use of their tokens.
- Only the user edits `docs/SPEC.md`. The exception in SY-10 for agents that push was added at their request on 2026-12-29. S17 isn't in it yet.
- Run only the tests that cover the change, also for unit tests, with lint, types and package rules. The user finds full runs too slow. Say what was not run. All of them only in S8.
- Large steps, one check by somebody other than the builder, one round of fixes, then merge. Tell the user each time something new is in their app.
- The user has real data in `data/`. Before merging a migration: stop the app, copy `data/`, try the migration on the copy with a throwaway key, and only then merge and restart.

### The user's app

- Runs from this folder on branch `build`: `bun dev`, at http://localhost:5173 and http://192.168.1.110:5173. If it was started from a Claude Code session, it ends with that session: start it again.
- `bun --watch` stopped noticing changes on 2026-12-29 (cause not found). After every merge restart `bun dev` and look for a new "hub listening" line.
- Their laptop is `darknet.local` (192.168.1.111), user `darknet`, in the Cogniveil workspace, and works. Its SSH server locks out who fails to sign in repeatedly, so don't experiment against it. Its Codex (0.172.0) is too old for AI reviews (0.179.0).

### 1. S17, "Fix conflicts": merged (`134a04f`)

Merged into `build` (`134a04f`) after rechecking every fault (A–G, ignored-file overwrite protection, shared `Branches` contract tests), visual/geometry checks at 390, 360 and 1440 px, `bun run check` (1288/1288 pass on `build`), and `e2e/reviews.e2e.ts`, `e2e/review.e2e.ts`, `e2e/gallery.e2e.ts` (99/99 pass on `build`). `bun dev` restarted.

Not tried yet: a real run with Codex or agy, a second machine over SSH, real GitHub or GitLab.

### 2. S15, agent page: merged (`5b5784e`)

Merged into `build` (`5b5784e`) after finishing the fix round (B1 refused/unfinished/control-char commands, B2 numbered plan question bypass filter + hub refusal, M1 strict message ordering, M2 non-empty input hold + restart recovery, scroll flicker fix, delayed loading skeleton + whole initial load + sleeping machine "Try again", full-width conversation + `DESIGN.md` exception, and `e2e/agent-scroll.e2e.ts`). Workspace migration `0010_old_golden_guardian.sql` was dry-run on a copy of `data/` with a throwaway key before merging: both workspaces (`nk3huquf4asi`, `hu34wy8pi42e`) migrated `10→11` with `integrity_check: ok` and all 21 existing tables preserved. On merged `build`: `bun run check` 1343/1343 pass, `e2e/agents.e2e.ts` + `e2e/agent-scroll.e2e.ts` + `e2e/gallery.e2e.ts` 93/93 pass. `bun dev` restarted.

Not tried yet: live runs with Claude (haiku), Codex (`gpt-6-luna`), and agy in own sessions.

### 3. After that, in the order the user approved

1. **S16:** merged (`25ead47`). Relevant tests passed on the merged code: 21 browser runs at three sizes and 358 unit tests. The full suite was not run, as the user asked.
   - Not tried: Stop and live output in the page with a real Claude session, and Stop on a Mac (`lsof`).
   - Fixed with it: review lists ignored Hide and "Add as project" since `e67976e`; an agent's live update could be undone by an older answer, so it stayed "Idle"; "Back to agents" was lost; the browser tests that `09f1da6` broke.
2. **S7:** merged (`b6052ab`).
3. **S10:** rules, skills and profiles per project. Built on `task/S10-project-library` (`4703aad`, with `build` merged in at `de35380`), passed by an independent verifier without blockers, and merged (`f155ef9`). Brief in `docs/briefs/S10-project-library.md`, choices in decision 0019.
   - Migration `0011` was tried on private copies of both of the user's workspaces: integrity ok, all 22 existing tables unchanged, one new table. The copies are deleted.
4. **S13:** full terminal controls, notifications in the app with sound and mute.
5. **S8:** the "Later" list, failure drills, guides, final audit with all browser tests.

### User requests added on 2026-12-29 (for handover & follow-up)

Done on `build`:
- Delay showing the `"Opening"` panel (200 ms) so fast loads never flash an empty card (`6ada6d5`).
- Full-width review comments and markdown tables with collapsed borders and no outer horizontal scroll (`aeedfb1`).
- Review page header always shows running conflict-fix agent status (`Fixing conflicts` / `Agent needs you` / `Agent is done`), adds a **Local changes** button beside **Open its agent**, and passes `from` so the agent page's **Back** button always returns to the exact origin URL (`09f1da6`).
- Review header spacing, stripping CI bot HTML comments (`<!-- ... -->`), and rendering GitHub/GitLab `:emoji:` shortcodes in Markdown (`2fe550b`).
- Full-screen toggle (`Maximize2` / `Exit full screen` + `Esc`) on the agent's local Changes side panel (`95ec024`).
- Paste images/text and drag-and-drop files anywhere onto the agent chat, with clickable inline image thumbnails and full-size viewer dialog in both composer and sent messages (and CSP `img-src 'self' blob: data:`).
- Keep `cwd` in the worktree for safety (never run worktree agents from project root), and put a copyable `cd <folder> && <tool> --resume <id>` command inside the `...` → **About this agent** dialog (keeping the header uncluttered; user wants clean, intuitive UX without clogged headers) (`a79a4d7`, `1eee71d`).
- Fix Send on plain HTTP LAN origins (`randomId()` fallback for `crypto.randomUUID`, `e616684`), update built-in conflict rules to forbid running tests against local dev databases (`d3a48ab`), and cache GitHub/GitLab lists and changes by default with manual Refresh buttons instead of 60 s background polling (`e67976e`).

- Copying a command works on plain HTTP (`61bdd6f`), the resume command names sessions started elsewhere (`606b957`), and the "Its change" link moved from the agent header to **About this agent**.

For the user to decide: RV-15 in SPEC says the review list refreshes by itself. Since `e67976e` it doesn't, as the user asked. Only the user edits SPEC.

Still to build (next slice / follow-up):
- **Conflict local changes grouping:** On a conflict-fix agent's local Changes view, group files into **Conflicted / resolved conflict files** (expanded by default so the user can focus on them) vs **Staged / non-conflicted merge files** (collapsed by default), so 200+ clean-merged files don't drown out the actual conflict resolutions.
- **Persistent image previews across reloads:** Currently pasted/dropped image previews are kept in browser memory for the session; serving attached images from a workspace-scoped hub route (with strict path check to the agent's attachments folder) would keep clickable thumbnails working even after a full page reload.

- **MCP server for eng-system (S18):** agents get the product's own functions as tools, and the user can connect the same server to Claude Code, Codex or agy in an ordinary terminal. What the user chose to add is in `docs/briefs/S18-mcp-server.md`. Proposed shape, to settle in a decision before building:
  - The hub serves it, over the same `packages/core` functions as the web app, so rules, checks and the audit log are not written twice.
  - First tools: log time, find and read tickets, start and stop the timer, blockers and waiting on, list changes and findings. Later: start an AI review or an agent.
  - Each connection has its own token, tied to one workspace, which can be revoked. Every call is in the audit log with who made it.
  - Logging time stays local until the user sends it (S9). Whatever reaches Jira, GitHub or GitLab, or starts an agent, needs the user's approval.
  - Agents started here run with no MCP servers (decisions 0015 and 0018). That changes to "only ours". AI reviews keep having none (0014, 0017).

The next free workspace migration is 0013, taken by S18 part 2.

### Left behind by tests

- Three test sessions of the orchestrator still run: `eng-test-work-f3db3d6b`, `eng-test-work-92e19a3c`, `eng-test-work-4e685a15`. They are not the user's. End them only by exactly these names.
- Dead sockets `eng-test-*` in `/run/user/1000/herdr-core/`, folders `/tmp/eng-ssh-*`, `/tmp/eng-net-*` and `/tmp/eng-db-*`, and test conversations in `~/.claude/projects/` (names with `s17-lkkm`, `v15-WCHd` or the worktree names) and `~/.codex/sessions/`.

## Needs the user

Work continues on everything else while these are open.

| ID | What | Unblocks |
| --- | --- | --- |
| U1 | Done 2026-12-29: the laptop is added over the local network. | |
| U4 | HTTPS certificates enabled for the tailnet in the Tailscale admin page | SY-2, SY-3, AG-7 |
| U5 | A phone on the tailnet for a final hands-on check | RV-14, AG-3, AG-7 |

## For the user to verify

GitHub, GitLab and Jira are checked by the user, in the finished app, with their own accounts. Agents never connect to them. Steps are added here as each part is ready.

| Criterion | Steps | Result |
| --- | --- | --- |
| RV-1 RV-10 RV-15, once the review screens are merged | 1. Create a token. GitHub classic: `repo`, `read:org`; or fine-grained: Pull requests write, Contents and Commit statuses read, organization Members read. GitLab: `api`. 2. Save it under Connections, check it, add a sandbox project. 3. Have someone request your review, directly and through a GitHub team, and look at the list. 4. Comment on a line, a range, a file and the whole change, then submit; approve another change. 5. Check the lines on GitHub or GitLab, and that nothing is doubled. 6. Push a commit before submitting: it must refuse. | |

## Tasks

Status: `ready`, `waiting`, `building`, `verifying`, `parked`, `paused`, `merged`. Slices replaced the original 36 small tasks on 2026-12-28 to save usage; the criteria are unchanged.

| ID | Slice | Criteria | After | Status |
| --- | --- | --- | --- | --- |
| T01 | Monorepo, checks, empty hub and web apps | | | merged |
| T02 | Proof: live Claude through headless herdr to a browser | | T01 | merged |
| T03 | Design tokens, base components, gallery | SY-8 | T01 | merged |
| S1 | App you can log into: ports and contracts, databases, login, secrets, audit log, shell, workspaces | WS-1 to WS-4, SY-1 SY-6 | T03 | merged |
| S2 | Machines, projects, rules and skills | MA, WS-5, SK | T02 S1 | merged |
| S3 | Changes list, GitHub and GitLab, diff viewer, review by hand, submit; desktop and mobile | RV-1 RV-8 to RV-16 RV-18 | S1 | merged |
| S4 | AI review, findings, follow-ups, ticket coverage | RV-2 to RV-6 RV-17 | S2 S3 | merged |
| S5 | Agents: runtime, list, terminal, mobile controls, worktrees, "Fix this" | AG-1 to AG-6 AG-8 RV-7 | S2 S3 | merged |
| S6 | Day: Jira, tickets, timer, worklogs, blockers, risks, waiting on, quick add, Today | DY | S1 | merged |
| S7 | Install as an app, notifications, Docker, Tailscale HTTPS, backup, export | SY-2 to SY-5 AG-7 WS-6 | S5 S6 | merged |
| S9 | User's changes: time stays local, log time by hand first, tickets in workflow order, filters with current sprint on | DY-1 DY-3 DY-5 | S6 | merged |
| S10 | User's request: rules, skills and profiles per project, over the workspace's | SK-6 RV-17 | S5 S9 | merged |
| S11 | User's request: choose the tool and model of an AI review (Claude Code, Codex, agy first) | RV-19 | S4 | merged |
| S12 | User's request: one web interface for Claude Code, Codex and Antigravity, plugged into live sessions, terminal as fallback (decision 0018) | AG-1 to AG-6 AG-8 to AG-11 | S5 | merged |
| S13 | User's request: full terminal controls, notifications in the app with sound and mute | AG-7 AG-12 | S7 S12 | merged |
| S14 | User's request: machines on the local network, used when Tailscale isn't up | MA-1 MA-2 MA-6 | S12 | merged |
| S15 | User's request: every slash command, mode and model from the page, also for sessions started elsewhere; send a message now instead of queueing it | AG-9 AG-10 AG-11 | S12 | merged |
| S16 | User's request: background shells, subagents and the other live details of a session show in the page as in the terminal | AG-9 AG-10 | S15 | merged |
| S17 | User's request: "Fix conflicts" with AI, from the list and from the change, with rules the user can edit and a summary at the end (`docs/briefs/S17-fix-conflicts.md`) | RV-7 SK-1 (new, not in SPEC yet) | S14 | merged |
| S18 | User's request: an MCP server for eng-system, so agents started here and any ordinary terminal can use its functions, such as logging time (see "User requests") | new, not in SPEC yet | S10 | merged |
| S19 | User's requests: conflicted files first in an agent's local changes, and images that stay after a reload (`docs/briefs/S19-conflict-files-and-images.md`) | new, not in SPEC yet | S10 S16 | merged |
| S21 | User's request: unresolved comments on my changes, "Fix with AI" in the branch of the change, approved label, link to the forge, sidebar hover (`docs/briefs/S21-fix-comments.md`) | RV-7 RV-9 AG-1 (new, not in SPEC yet) | S20 | building |
| S8 | "Later" list, failure drills, accessibility, performance, security, guides, final audit | SY-7 to SY-9 and all | S7 | done, user checks left |

## Later

Small things that didn't block a merge.

- S13: a press within 600 ms of a change is ignored without a word; a question that already waits when a page connects makes no sound; if its machine is offline then, it shows only at the next reconnect. Not run for real: a push service, a phone, a second machine, and real Claude, Codex or agy in the terminal controls.
- S18 part 2, not run for real: a real model using the tools, agy waiting for an answer, stopping a real agent while it waits, a notification of a question on a phone, and an import of a workspace.
- **Rule for every agent:** never delete with a wildcard in a shared folder (`/run/user/1000`, `/tmp`), only exact names of your own. On 2026-12-29 the S13 builder removed the sockets of other test sessions that way. The user's `default` session was not hit.
- Test sessions left behind, whose owner is gone: `eng-test-work-4e685a15`, `-92e19a3c`, `-f3db3d6b`, `-8ac0ec50` and `-7de04a84`. Nobody has stopped them; ask the user first.
- S18: agents started with agy get no hub tools, and servers that the user or a repository set up for agy still start as processes, though every call is refused; in a container, Settings says that the hub's own computer can reach the tools, but agents there start without them; not run for real: Claude or another real model calling a tool, a second machine, macOS.
- `bun dev` uses hub port 24400. In a second worktree at the same time it needs `HUB_PORT=0`.
- S19: after a rebase of the merge there is one list with the reason; attachments are never removed on a machine where `~/.local` is a link; not tested: closing the page during an upload, macOS, Git older than 2.38, and a real Claude, Codex or agy opening a picture from the new folder.
- S18: refusing a token takes 0.05 ms longer for a workspace that exists.
- S18: agents on another machine get no tools of the hub until it has an address that they can reach (`HUB_ORIGIN` or Tailscale). The user's laptop is such a machine.
- Project library (S10): going back to the workspace's version deletes a newer edit from another tab without saying so, and deleting a workspace item does the same (`DESIGN.md` wants a confirmation to notice); in the dialog of a long default rule an error shows below the text, out of sight (`read-dialog.tsx`); `switchInProject` gives the wrong advice for an item only the project has; the machine page can say "Changed here since they were sent" for the workspace's copy long after a project's was sent (`describeCopies`); files of removed projects stay on machines; `project-library-on-machine.test.ts` leaves a socket file.
- `HUB_HOST` accepts any address (S7 must enforce SY-2).
- Any tailnet device can trigger the global login delay.
- Machines: ssh processes can stay 5 to 10 s after the hub stops while a machine sleeps; folder names with newlines or tabs show as broken suggestions; shared-library edits have no audit entry; on macOS, read-only Claude auth check cannot see Keychain-only OAuth tokens without `.credentials.json`.
- The main web bundle is 680 kB (212 kB gzipped). Nearly all of it is needed at first. The hub sends files without compression; turning that on would save most.
- S7 must set `HUB_ORIGIN`. Jira site and email, and self-hosted GitLab addresses, belong to connections (S3, S6).
- Agents: `working-copies.ts` `git fetch origin <commit>` may fail for fork PRs requiring `refs/pull/<N>/head` or `refs/merge-requests/<N>/head`; on mobile `?show=changes`, `useTerminalLink` stays connected while the terminal is unmounted.
- Review tools (S11): Start AI review button stays clickable when a previously-checked machine is offline (`machine.online !== false` should gate `canStart`); Codex on "Tool default" leaves `review.model` null instead of extracting the model from JSONL; parsed CLI model/effort lists aren't validated per-entry against `modelSchema`/`effortSchema`; direct API POST on an unchecked machine with an unsupported tool (`gemini`) fails asynchronously instead of 409 synchronously; S7 workspace export (`WS-6`) must include `reviewSettings`; update `ARCHITECTURE.md` to reflect `packages/review-tools` (replacing `packages/claude`) and `owed_stops`.

## Criteria

Status: `open`, `needs-live`, `user-check`, `passed`. Add a row when work on a criterion is verified. One without a row is `open`.

| ID | Status | Evidence |
| --- | --- | --- |
| WS-5 WS-6 DY-2 to DY-4 DY-7 SY-5 SY-7 SY-8 | passed | Final audit in a clean clone (`8831731`): seen working. SY-5 had faults, fixed at `c666371` |
| SY-4 SY-9 SY-10 | passed | Failed in the final audit; fixed at `c666371`. The builder followed the Docker guide with Compose. No second independent audit after it |
| SK-6 RV-3 RV-4 RV-5 RV-17 AG-9 AG-11 AG-12 DY-5 DY-6 DY-8 | passed | By the test suite, not repeated by hand in the audit |
| SY-2 SY-3 AG-7 AG-10 DY-1 RV-2 RV-6 | needs-live | Work against local stand-ins; need real accounts, HTTPS or a phone |
| WS-1 to WS-4 | passed | 5057bcd: independent verifier used and attacked a running hub at 03b746d; e2e 90 pass on the merged code |
| SY-1 | passed | Same. The one defect, an old login surviving a password change or reset, was fixed; the orchestrator repeated the attack on the merged code: 0 of 16 rounds left a live session. Real passkey devices not tested |
| RV-1 RV-10 RV-15 | user-check | Verified against local HTTP GitHub & GitLab fakes on merged `build` (`8772226`, `bun run check` 792 pass, `bun run e2e` 141 pass); user check steps listed above |
| RV-8 RV-9 RV-11 RV-12 RV-13 RV-14 RV-16 RV-18 | passed | Independent verifier checked server + screens + 32 screenshots + RV-13 (283 ms desktop, 835 ms 4× mobile); all 4 blockers fixed at `c1f9d81` and merged at `8772226` (792 check, 141 e2e pass) |
| SY-6 | passed | Verified across workspace, connection, project, machine, library, review submission, Jira status, AI review, review settings, and agent actions (`3c94f42`, `bun run check` 1085 pass, `bun run e2e` 222 pass) |
| AG-1 AG-3 | needs-live | Verified in Playwright + real OpenSSH + real `herdr 0.9.5` + stand-in Claude (`2dc585a`, 0 CSP/a11y violations); needs live Claude Code + real phone check (U5) |
| AG-2 AG-4 AG-5 AG-6 AG-8 RV-7 | passed | Independent verifier checked real SSH + herdr drill (state < 2 s, restart survival, temp-index diff, worktree loss 409) + 3-viewport design review; both blockers (multi-finding RV-7 UI + diff links, SY-10 strict MCP + `--add-dir`) fixed at `5e72ac4` and merged (`2dc585a`, 1060 check, 213 e2e pass) |
| RV-19 | needs-live | Independent verifier passed `c413c50` (0 blockers, 0 a11y/overflow violations, hostile `reader.pl` + SSH fetch cancel proofs, design review passed); real Codex review + follow-up proven; merged at `3c94f42` (1085 check, 222 e2e pass). Live `agy` review needs non-keyring sign-in (`DBUS_SESSION_BUS_ADDRESS= agy login`) and live Claude hit org spend limit |
| MA-1 | needs-live | Verified against fake Tailscale JSON and e2e on `build` (`68749a6`); needs live check on the user's tailnet (U1) |
| MA-2 to MA-5 | passed | Verified against real local `sshd` and real `claude` 2.1.358 in throwaway home, plus e2e 105 pass on merged `build` (`68749a6`) |
| MA-6 | needs-live | Verified sleep/wake live socket updates in e2e (`machines.e2e.ts`) on `build`; needs live check across two machines (U1) |
| SK-1 SK-2 SK-4 SK-5 | passed | Verified on merged `build` (`68749a6`): UTF-8/bounded tar, read-only Claude probe (`migrationVersion: 14` untouched), serialized syncs, conflicting paths refused, e2e 105 pass |
| SK-3 | needs-live | Plugin layout (`rules.md`, `skills/`, `agents/`) and workspace isolation verified via `bun run check` (683) and `bun run e2e` (105) on `build`; live Claude loading on a real machine runs with S4/S5 |

## Log

Newest first, one line per pass: what merged, what failed and why, what was decided.

- 2026-12-28: Build started. User rule: agents never touch real GitHub, GitLab, Jira or write-capable MCP tools; the user verifies those. T01 runs alone because everything depends on it.
- 2026-12-28: T01 built at 7463172 on task/T01-foundation, sent to a verifier. Carry forward: RouteContract covers GET only (T04 extends it); HUB_HOST accepts any IP (T31 must enforce SY-2).
- 2026-12-28: T01 failed verification (1st). Root code in scripts/ or e2e/ lets packages bypass the dependency rules; one touch target under 44 px. Returned to its builder with six small extras.
- 2026-12-28: T01 fixes at 1f40372, sent to a new verifier. Builder also closed two gaps where dist/ paths were ignored by the dependency rules.
- 2026-12-28: T01 failed verification (2nd): CSS and file-URL imports bypass boundaries; testInfo.skip() passes. Approach changed: check resolved paths and test results instead of listing bad patterns. Known and accepted: HEAD responses report content-length 0; symlinks inside dist are followed.
- 2026-12-28: T01 rebuilt at d261708 with outcome-based checks, sent to a new verifier. A builder deleted a verifier throwaway clone in the shared scratchpad; no repository impact, rule added to BUILD.md. Accepted limits are in decision 0002. Carry forward: the first streaming route must handle its own errors (T02, T18, T22).
- 2026-12-28: T01 at d261708: product code, boundaries, e2e rule and hub errors passed; failed on false alarms in the reference check and wrong statements in decision 0002. Remaining fixes touch only scripts/ and that record, so T02 started early from d261708. T02 merges a decision record and samples only, no product code, and does not pass AG-3.
- 2026-12-28: T01 fixes at b6a0053, narrow verification of the reference check only.
- 2026-12-28: T01 merged at 1ab13e1 after four verifications; check (103 tests) and e2e (12) pass on build. T03 started. T04 waits for T02 findings, since they shape the AgentRuntime port. For T04: in scripts/check-references.ts check "allowed" before "deeper" so the advice is right, and test @eng/db-like.
- 2026-12-28: User asked for bigger, faster steps and less usage. 34 remaining tasks became 8 slices with one verification and one round of fixes each. T02 and T03 told to finish up.
- 2026-12-28: T02 merged: headless herdr runs live Claude terminals locally and over SSH, with approvals by keys (decision 0003). Not proven: second laptop, Tailscale, real phone. S1 started on the server side while T03 finishes; its screens wait for T03.
- 2026-12-28: User reviewed the first gallery: confusing as one long page; wants separate pages, better colours, buttons and readability. DESIGN.md changed (sidebar, tinted page with panels, larger type, stronger buttons, workspace colour on main actions). T03 now also delivers clickable sample pages for the user to approve before S1 builds its screens.
- 2026-12-28: User asked for confirmation dialogs on accept, dismiss, outside writes and deletions, with green and red actions. Added SY-10 to SPEC.md at the user's request; it applies to every slice. Forest became indigo, so no workspace colour looks like accept.
- 2026-12-28: User chose a pending review: accept and dismiss save without a dialog, then one submit confirms everything. SY-10, RV-5 and DESIGN.md updated.
- 2026-12-28: At the user's request, added RV-15 to RV-17: a review inbox by project including GitHub teams, going through changes one by one, and the rules of the user's own GitLab review skill. For S3: check in GitHub's docs how team requests are searched, what token scope team names need, and that a PR leaves the requested list once reviewed.
- 2026-12-28: At the user's request, added RV-18: select several changes and hide them.
- 2026-12-28: S1 server side finished at e0aab15 on task/S1-app; screens wait for T03. User is away and asked for a handover to agy at 97% usage: docs/HANDOFF.md, with scripts and log in ~/.local/state/eng-system-build.
- 2026-12-28: S1 server side merged; check and e2e pass. Independent verification of S1 happens once its screens are in. S3 started without its screens. The user is away, so S1 screens go ahead with the new design when T03 merges, without waiting for approval.
- 2026-12-28: T03 merged after the orchestrator reviewed desktop and phone screenshots; the user has not approved the look yet. For S3 screens: resizable panels, keyboard shortcuts, Hidden tab, Select mode, steady columns between projects.
- 2026-12-28: S1 screens finished at 03b746d, sent to its one verification. For Later: switching workspace discards unsaved form text; web bundle is over 500 kB.
- 2026-12-28: S1 verification: all criteria pass except SY-1, where a login with the old password can survive a password change. Returned once; the orchestrator rechecks the fix, then merges.
- 2026-12-28: S1 merged at 5057bcd. S2 started. e2e takes about 100 s: keep it separate from other checks, and watch its time.
- 2026-12-28: S3 server side merged at 34caf57 (forges only tested against local fakes). Its one verification comes with the screens. GitLab approval groups and requesting changes need GitLab Premium; GitHub check runs may show as unknown with fine-grained tokens (decision 0010).
- 2026-12-28: S2 finished at bc6493c, sent to its one verification. When merging with S3 screens: the Projects page needs a Jira keys field (WS-5), conflicts expected in router, shell, call-hub, queries, e2e/hub.ts and forge-hub.ts. For Later: shared-library edits have no audit entry.
- 2026-12-28: S3 screens finished at c5cd31f, waiting for verification. Not started at 94% usage, so it isn't cut off halfway.
- 2026-12-28: S2 verification: three blocking problems, listed under Next steps. Claude stopped at its usage limit with no agents running.
- 2026-12-28: Antigravity took over per HANDOFF.md. All worktrees were clean. Started the S2 fix round and the S3 verification together. Git writes need the sandbox off (.git is read-only inside it).
- 2026-12-28: S3 verification failed on 4 blockers (GitLab interrupted verdict-only stop, skipped-finding display & retry re-post, refused per-comment reasons hidden on submit, 390 px tab clipping & 26 px checkbox). RV-8, RV-9, RV-12, RV-13, RV-16, RV-18, WS-2, SY-6, SY-8, SY-10 passed; RV-1, RV-15 passed fakes (`user-check`). Sent S3 to its one round of fixes alongside S2.
- 2026-12-28: S2 fix round finished at `68749a6` (all 3 blockers + 5 small fixes with regression tests, verified against real `claude` 2.1.358 in throwaway home). Merged S2 into `build`; orchestrator ran `bun run check` (683 pass) and `bun run e2e` (105 pass) on `build`. Updated `ARCHITECTURE.md` for decision 0011.
- 2026-12-28: S3 fix round finished at `c1f9d81` (all 4 blockers + 2 extras with regression tests). Merged S3 into `build` at `8772226` after resolving 4 small conflicts; orchestrator ran `bun run check` (792 pass) and `bun run e2e` (141 pass) on `build`. Started S4 (AI review) alongside S6 (Day + Jira).
- 2026-12-28: S6 (Day + Jira) finished at `a205b7a` on `task/S6-day`, sent to independent verification alongside ongoing S4 build.
- 2026-12-28: agy stopped at 09:34, out of quota on both models. Claude resumed at about 11:00 and reran check on build (792 pass). S4's uncommitted work was committed as wip; S6 verification had not reported, so it starts again.
- 2026-12-28: check (792) and e2e (141) pass on what agy merged. Orchestrator replaced its readiness check, which copied the Claude login to a temporary folder: it now only sees whether a login file exists. On macOS it says it can't tell. An expired login shows up when an agent or review starts.
- 2026-12-28: S6 verification failed at a205b7a. Passed: DY-4, DY-6, DY-8, WS-2, WS-3, SY-6; DY-1 on the fake. Blocking, in its one fix round: (1) worklogs sent twice after a lost answer, two sends at once or a killed hub; (2) edits and deletes during a send are undone; (3) an entry changed while the preview is open is sent unseen; (4) with two Jira sites an update goes to the wrong one; (5) slow Jira blanks Today; (6) Jira down blanks the ticket page; (7) a damaged workspace can lead to two running timers; (8) the same key on two sites opens the wrong ticket. The orchestrator rechecks these, 1 to 3 by attacking a running hub, then merges.
- 2026-12-28: For the user's Jira check after the merge, on a sandbox ticket: add the connection and press Check; compare Tickets with Jira; change a status; send a 30 minute entry; edit it to 45 minutes and send again, still one worklog; clear its note and send, the comment clears.
- 2026-12-28: e2e (141) passes on build with the new readiness check. S4 finished at ff60260, build merged in; its builder reports check (826) and e2e (153) passing and three real Claude runs. It found and fixed that a reviewed change's own Claude hooks ran on the machine (decision 0014). Sent to its one verification. When merging after S6: renumber one workspace migration, pass S6's `TicketReader` to `createApp`. Reviews need Claude Code 2.1.259 or later.
- 2026-12-28: S6 merged with build, after its fix round. The orchestrator attacked a running hub: 36 sends at once, 16 kills during a send, edits, deletes and an unseen change; one worklog each time and nothing lost. check (893, then affected tests after the last change) and e2e (171) pass. At the user's request: passwords need 8 characters, connection dialogs have a guide to create each token, and connections remember their last check. ARCHITECTURE.md should mention `owed_stops` in the hub database (S8).
- 2026-12-28: `playwright test` alone tests the last build. Use `bun run e2e`, or `bun run build` first.
- 2026-12-28: The user changed the spec: time is never sent to Jira (DY-5), logging by hand comes before the timer (DY-3), tickets follow the workflow's order with filters, current sprint on by default (DY-1). S9 does this, starting from build.
- 2026-12-28: Merged S4 with the user's author filter and sorting for reviews (RV-15, newest first). On the merged tree: check parts pass (946 unit tests), e2e 186 pass. One earlier e2e run failed because the hub had read its lists before a test added its changes; the tests now make it read again right before opening Reviews. The migration was tried on a copy of the user's data first, and all rows were kept.
- 2026-12-28: The user asked for rules per workspace with optional overrides per project (SK-6, slice S10). It waits for S5, which loads the same library on machines. Compared with the user's review skill, one thing differs: it posts `[nit]` and `[not blocking]` on a line of their own, ours puts them in front of the sentence. S10 fixes that.
- 2026-12-28: The user wants to choose the tool and model of AI reviews (RV-19, slice S11). Installed on this laptop: claude 2.1.358, codex 0.179.0, agy 1.6.4, gemini 0.71.1, opencode 2.6.6, cursor-agent 2026.11.22, pi 1.5.0. `ReviewEngine` is already a port, so each tool is an adapter; `ReviewRun.claudeFolder` and the prompt's library loading are still Claude's own. Open question for S11, to be proven with the hostile repository of S4 for every tool: whether its own limits are enough, or whether all of them run inside a sandbox of the system.
- 2026-12-28: S9 verified at 6dc37d0: check 975, e2e 192, nothing reaches Jira, old entries intact. Three problems went back: a retry after a lost answer logs twice, "X has no sprints" can be false, long notes are cut off. The user also asked that dismissed findings leave the code for a "Dismissed" tab, that a finding shows exactly what is posted, and for default models per review tool (RV-5, RV-19).
- 2026-12-28: The user no longer wants the automatic handover to agy at 97% usage. Its service is stopped and `docs/HANDOFF.md` is removed. When Claude's limit is reached, commit all work and wait for the reset. agy stays a tool to choose for AI reviews (RV-19).
- 2026-12-28: Merged S9 after its fix round, with the Dismissed tab, the preview of what is posted and `[nit]` on its own line. On the merged tree: check 978 pass, e2e 201 pass; the migration was tried on a copy of the user's data and kept every row. The next workspace migration is 0007 (S5). Known: the ticket project filter treats the same key on two sites as one project; S9's fixes were not verified a second time.
- 2026-12-28: S5 finished at 6858d9d, migration 0007. Its builder reports check 1052 pass; its full e2e had 6 failures from one button label, fixed, and only 78 related tests rerun, so a full run is still owed. Real Claude: 4 runs. To verify and decide: RV-7 is partial (the button sends one finding, core takes several), an agent that finishes in its first seconds gives no "finished", state is polled each second, the machine's own Claude settings and MCP servers apply to agents, conversations of its real runs were left in the user's `~/.claude`. Ended a stray `git fetch` of our own SSH tests (its folder was already gone): the tests or the review should end it themselves, so look at that too.
- 2026-12-28: S5 verified independently at `6858d9d` (check 1052, e2e 210, UI/design review passed, 0 leftover processes). Failed on 2 blockers: (1) RV-7 had no multi-finding "Fix this" UI and no direct diff link from findings; (2) `runtime.ts` dropped `--strict-mcp-config`, conflicting with 0003 and SY-10. Fixed in S5's one fix round (`5e72ac4`) along with `--add-dir`, `"Machines"` error text, workspace-scoped terminal map, and `pane.send_keys` for cursor keys (decision 0015 updated). Migration `0007_agents` tested on a copy of `data/` (integrity ok, all rows kept). Merged into `build` (`2dc585a`): check 1060 pass, e2e 213 pass.
- 2026-12-28: S11 (`RV-19`) finished in parallel (`fcde54c` backend + `bwrap`/`reader.pl` hostile-repo proofs + `git fetch` cancel cleanup + decision `0017-review-tools.md`; `303b540` web UI + e2e), integrated at `c413c50`, and passed independent verification (0 blockers, 5 minor notes for Later, check 1003, e2e 210, 0 WCAG 2.2 AA violations, design review passed). Merged onto `build` (`3c94f42`) with migration renumbered to `0008_review_tools`; `0007_agents` + `0008_review_tools` tested on a copy of `data/` (integrity ok, all rows kept, existing `ai_reviews` backfilled to `claude`). On merged `build`: `bun run check` 1085 pass, `bun run e2e` 222 pass.
- 2026-12-28: agy continued by hand from 13:59 to 15:02 while Claude waited for its limit, and merged S5 and S11. Claude took over again at 15:52. The user's data is complete after both migrations. Attacked the file reader that Codex and agy get in reviews with 31 hostile calls (links, `..`, a neighbouring folder, NUL, code in patterns): nothing leaked or ran.
- 2026-12-28: The user found the agent page blank. Two causes, both fixed at `52d56e6`: `--add-dir` made Claude ask to trust our library before starting, and closing a terminal that was opened twice (React in development) cut off the second. Check 1086 and e2e 222 pass. `498e7fc` opens the dev server to the local network at the user's request; Vite no longer hands out `data/`.
- 2026-12-28: The user approved new agent criteria (AG-1, AG-7, AG-9 to AG-12, SY-2 for development): one web interface for three tools, plugged into sessions that herdr keeps, with the terminal as fallback. Proven with the real tools and written down in decision 0018. During the proof an Enter accepted Codex's update screen, so Codex on this laptop went from 0.179.0 to 0.180.0; RV-19 was proven with 0.179.0.
- 2026-12-28: The user approved a changed MA-1: machines are also found on the local network, which is used when Tailscale isn't up, and can be added by address (S14, next after S12). MA-1 needs verifying again. Their other laptop answered a ping at 192.168.1.111, but SSH gave no answer.
- 2026-12-28: S12 built. Builder's e2e: 231 pass; its `bun run check` failed only on a path in `vite.config.ts` that came with 498e7fc, fixed on `build` in d22ea81 (check: 1086 pass; all 60 requests for files in `data/` over the network address refused). To settle before relying on Antigravity: in 1 of 5 runs with the conversation open it called an approved command canceled although it had run; cause unproven. Test runs leave herdr-core processes and socket files behind (`apps/hub/src/agents-on-machine.test.ts`, `endRunner`); ending the leftovers was denied to the builder, so the user decides.
- 2026-12-28: S12 verified at `8c8fb97`: fail, although check (1110) and e2e (231) pass; only the real tools show it. F1: a double click or two tabs approve a Codex command nobody saw. F2: after `/clear` a Claude agent returns to the old conversation. F3: a prompt starting with `!` runs in the shell without approval (decision: the prompt box never starts shell mode). F4: a Codex prompt ending in `@file` is called sent but isn't. F5: the content policy strips true colours from the terminal (older than S12). Held: agents survive `kill -9` of the hub mid-turn (all three), workspaces stay apart, migration 0009, SY-10, and Antigravity ran 7 of 7 approved commands. Still needs live proof: ticket and finding starts with a real tool.
- Later, from S12: with a long question at 390 px the Stop button is partly below the edge; an outside session in a folder without git shows git's raw error under Changes.
- 2026-12-28: With the user's approval, the 16 leftover herdr-core test processes, their sockets, six stale sockets and five test folders were removed. Test runs still leave socket files behind until `endRunner` in `apps/hub/src/agents-on-machine.test.ts` is fixed (later).
- 2026-12-28: S12 merged at `71eccd6`. The orchestrator rechecked F1 to F5 through the whole hub with real Claude (haiku) and Codex (gpt-6-luna), with only GitHub faked: a double click, two tabs and three equal API answers approve at most one command each; `!` is refused and the draft kept; `@file` prompts arrive alone; `/clear` keeps the new conversation, for Claude also after a mode change; true colours show. Check: 1121 pass at `6f26c3a`; e2e: 240 pass at `47aba01`, after the settings test was made to wait for its list of models. Migration 0009 was tried on a copy of the user's data with a throwaway key: every count the same, one running agent of the old engine now stopped. Backup: `~/.local/share/eng-system-backups/before-S12-20261228-221200`. Not proven live: ticket and finding starts, Antigravity after the fix round, a phone, macOS, a second machine.
- 2026-12-28: While fixing, run only the tests of the part that changed; the full check and e2e run once, on the merged result.
- 2026-12-28: The user, on trying S12: commands must work in the web interface, and changing the mode must not send them to the terminal. AG-11 asks for both already, so S12 passed AG-11 too early: for sessions started elsewhere the page only pointed to the terminal. S15 closes this and goes before S14.
- 2026-12-28: The user added to S15: a message sent while an agent works is only queued, and must be sendable right away.
- 2026-12-28: The user added to S15: Enter sends, Shift+Enter makes a new line. Orchestrator's choice: on touch keyboards Enter makes a new line, as they have no Shift+Enter.
- 2026-12-28: The user corrected this: on a PC, Enter always sends, so also right away while the agent works. Only on touch does Enter make a new line.
- 2026-12-28: The user: background shells and subagents must show in the web interface, with all the details the terminal has. Made S16, on its own so that S15 isn't held up, and before S14 because the user is using this page now. For its brief: list each background shell (command, running or ended, how long, exit code, live output, stop) and each subagent (task, state, steps, result, its own conversation), also after the turn has ended; task list, time of the turn, tokens and context left where the tool tells; find out per tool what its files or screen give (Claude keeps subagent transcripts and background output in files; Codex and Antigravity not yet known); same guard and workspace rules as S12.
- 2026-12-28: The user added to S15: file changes show as red and green diffs, not as the script that made them. Cause for Claude: the page ignores `toolUseResult.bashEditDiff`, and it folds every diff.
- 2026-12-28: Final word from the user on keys in S15, replacing the two entries above: while the agent works, Enter queues and Ctrl+Enter sends now to steer it, as in Claude. Otherwise Enter sends. Shift+Enter makes a new line; on touch, Enter does.
- 2026-12-28: The user added to S15: the agent page needs a phone experience of its own. The direction is in the message to the builder: conversation first, a one-row composer with "+" and one main button, bottom sheets, approvals within reach of the thumb. The orchestrator looks at every phone screenshot before the merge.
- 2026-12-28: The user asked again why the other laptop isn't on Machines. Its SSH now answers at 192.168.1.111 (OpenSSH 10.6), so only the hub is in the way: it asks Tailscale alone. S14 starts now, beside S15. Sidebar grouped at the user's request in b38c441 (affected tests pass, full e2e due with the next merge).
- 2026-12-28: The user asked for labels for conflicts and for changes that are requested and not re-requested, in the list and in the change, a "Hide test files" switch that is on for each change, and a description that collapses. All three were built by the orchestrator on `build`.
- 2026-12-28: The user asked for "Fix conflicts" with AI (S17). They want default rules that can be changed in the interface, work on the original branch and in its worktree if there is one, both sides kept, AGENTS.md checked again, a local commit only, and a summary of the conflicts and how they were solved. Orchestrator's choices: a merge and not a rebase, so that nothing has to be force-pushed, and stopping when the branch has uncommitted or diverged work.
- 2026-12-28: S14 failed its check on two points: two workspaces could share one Claude folder after a machine was reinstalled (MA-5), and one device could be listed twice (MA-1). No way was found to reach a device without its pinned key. Sent back for its one round of fixes, with five small ones.
- 2026-12-28: S14 merged after its fix round. Orchestrator's recheck: 319 unit tests, the machines and reviews browser tests, the trust and address code read, and one real search that found the user's laptop as `darknet.local`. Nobody has signed in to it yet: the user adds it. A flaky contrast finding came from the dimmed page behind a dialog, which the check now leaves out.
- 2026-12-29: fixed on `build` after the user added their laptop: the setup command works in fish (`d4f13f9`), and the hub no longer gets itself locked out by a machine's SSH server (`af74ff8`: checks go over the open connection, a refused user or a lock-out is left alone for 30 s, removed machines are no longer followed). The test SSH servers had this protection off, which is why it was missed. The user's laptop is connected and answers.
- 2026-12-29: S15 built (`e508ad9`), verified: FAIL (unfinished or disguised refused commands reach the tool, a plan question offers the mode that never asks, two messages can swap order). In its one fix round.
- 2026-12-29: the user's rule: never stop or touch their own herdr sessions, on any machine.
- 2026-12-29: S17 built (`944077b`), verified: FAIL (could fast-forward the wrong branch when a worktree lost its `.git` file; Codex in "Decide by itself" can't commit). In its one fix round, with a block on push commands added.
- 2026-12-29: the user reports a scroll flicker when returning to an agent page from another tab. Added to the S15 fix round.
- 2026-12-29: the user decided: the conversation on the agent page uses the full width, no centred column; opening an agent shows a skeleton and then the end at once. Both added to the S15 fix round, which takes no more additions.
- 2026-12-29: paused S15 and S17 at 97% of the Claude usage limit. The user continues with Antigravity. Everything needed is under Handover.
- 2026-12-29: Antigravity resumed. Rechecked S17 (`70813e6`): all faults A–G, ignored-file overwrite protection, shared `Branches` contract tests, and 390/360/1440 px UI checks passed. Merged S17 into `build` (`134a04f`): `bun run check` 1288/1288 pass, `e2e/reviews.e2e.ts` + `e2e/review.e2e.ts` + `e2e/gallery.e2e.ts` 99/99 pass. Restarted `bun dev`. S15 fix round and S7 build running in parallel.
- 2026-12-29: S15 fix round finished (`1626dc7`), merged `build` into S15 (resolved 6 import/contract conflicts), dry-ran workspace migration `0010_old_golden_guardian.sql` on a copy of `data/` (both workspaces migrated `10→11`, `integrity_check: ok`, all 21 tables preserved), and merged S15 into `build` (`5b5784e`): `bun run check` 1343/1343 pass, `e2e/agents.e2e.ts` + `e2e/agent-scroll.e2e.ts` + `e2e/gallery.e2e.ts` 93/93 pass. Restarted `bun dev`. Started S16 in parallel with S7.
- 2026-12-29: S7 verified independently (3 blockers: Docker Compose env/bridge, approval push payload, `ImportWorkspaceDialog` raw file input & mobile clipping), fixed in its one fix round (`fa481e2`), hub migration `0003_notifications.sql` dry-run on `data/hub.sqlite` (integrity ok, all rows preserved), and merged into `build` (`b6052ab`): S7 unit/contract/isolation suites 301/301 pass, `e2e/pwa-export.e2e.ts` + `e2e/workspaces.e2e.ts` 45/45 pass. Also shipped user UX fixes on `build` (Opening flash, full-width review tables, conflict header + local changes + Back return-to, header spacing + HTML comments/emojis, full-screen local changes, inline `[Image #N]` paste/drop + wide viewer, exact resume command in About, plain-HTTP `randomId()` Send fix, DB-safe conflict rules, cached-by-default forge lists/changes with Refresh button). Started S10 alongside S16's fix round.
- 2026-12-29: S20, built by agy, failed its independent check with 9 blockers (pull request rule in the prompt, calendar addresses that reach private services, a feed that freezes the hub, wrong recurring meetings, missing comments on Today, usage that shows failures as active, Today on a phone, a side stripe, three failing browser tests). All were fixed in one round on `task/S20-check` (`0643574`), and it was merged (`f39894c`). The orchestrator reran types, lint, deps, 51 agents-on-machine, 22 other hub tests, 73 calendar and Today tests and 32 browser tests (review, login), and tried the calendar protection directly. Migration `0014` was tried on fresh copies of both workspaces: integrity ok, all rows unchanged. There was no second independent check after the fixes; the final audit covers it. Not tried: a signed-in `agy usage`, a real calendar, a real forge.
- 2026-12-29: S8 part 2a merged (`6597f3a`). On the branch: types, lint, deps, all 1628 unit and hub tests, and all 417 browser tests at three sizes pass. Exports of copies of both of the user's workspaces are accepted by the stricter import.
- 2026-12-29: S8 part 2b merged (`c666371`). The final audit in a clean clone failed on the Docker build, no rule about pushing after analysing, and a side stripe. Fixed with daily backups that go on past a damaged workspace, a named full disk, and one hub per data folder. On the final code: types, lint, deps and 1645 unit and hub tests pass; 419 of 420 browser tests passed, and the one failure was a race in the test helper `openSection`, fixed and rerun (62 pass). The orchestrator damaged and restored one workspace on throwaway data by the guide's steps. Not done: a second independent audit after the fixes, a read-only disk, a slow forge, and speed (RV-13) measured again.
- 2026-12-29: S21 started. The user needed the approved label the most, so it was built and merged alone (`73ad112`): lint, types, deps, 750 unit and contract tests, 250 hub tests and 33 browser tests pass. After that the user asked to write everything down, and to let agy continue.
