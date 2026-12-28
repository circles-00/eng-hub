# Progress

Kept by the orchestrator. Rules are in `BUILD.md`.

**State:** building

**Now running:** Antigravity orchestrating. S2 merged into `build`; S3 fix round (builder, worktree agent-a9f170591da40b597) running. Starting S6 (Day + Jira) next. **Last pass:** 2026-12-28.

## Next steps

Kept current for whoever continues.

1. **S2** merged into `build` (`68749a6`, `bun run check` 683 pass, `bun run e2e` 105 pass). `ARCHITECTURE.md` updated for decision 0011.
2. **S3**, `task/S3-review` at c5cd31f: verified once (`bun run check` 627, `bun run e2e` 120, RV-13 283 ms desktop / 835 ms 4× mobile, 32 screenshots, 0 axe violations). Four blocking issues found; now in its one round of fixes, each with a test that fails first; the orchestrator then rechecks them itself and merges:
   - RV-11 / RV-10: stopping an interrupted GitLab verdict-only review that already succeeded on GitLab (`carriedOut: true`, `progress: null`) skips `forge.stopReview` and falsely reports `not_posted` (`packages/forge/src/gitlab/post-review.ts:66`, `packages/core/src/reviews/submissions.ts:212-214`).
   - RV-17: when all findings are skipped because someone else commented meanwhile, `submit-page.tsx:154` hides `SubmissionResult` (no author/link/finding shown) and saving `details.threads` causes a second submit to post the skipped finding; partial skips don't name which finding was left out.
   - RV-10: refused per-comment reasons (e.g. GitLab `/merge` quick action) are dropped by `submit-page.tsx:154-195` when `state === 'not_posted'`.
   - RV-14 / DESIGN: at 390 px, the Reviews tab bar clips `"Hidden"` mid-word (`tabs.module.css`) and Select-all group checkboxes are `26×44 px` (`choice.module.css`).
   Fix in the same round, small: clarify unposted verdict in `submission.tsx`; restrict `ExternalLink` to `http:`/`https:`.
3. Merge S3 once its fix round finishes and passes `bun run check` and `bun run e2e`. Expect conflicts in router, shell, call-hub, queries, `e2e/hub.ts` and `forge-hub.ts`. Afterwards add the Jira keys field to the Projects page (WS-5).
4. Start S6 (Day + Jira) now on `build` alongside S3's fix round, then S4 (AI review) once S3 merges, then S5 (agents, decision 0003 is required reading), S7, S8. S4 and S5 both build on S2's machines, so don't run those two together before the shared parts exist.

Look at the user's design preferences in the log and in DESIGN.md before building any screen.

## Needs the user

Work continues on everything else while these are open.

| ID | What | Unblocks |
| --- | --- | --- |
| U1 | Second laptop: on Tailscale, SSH enabled, herdr and Claude installed and logged in. The hub's public key gets added once S2 provides the setup command. | MA-6 and live checks across two machines |
| U4 | HTTPS certificates enabled for the tailnet in the Tailscale admin page | SY-2, SY-3, AG-7 |
| U5 | A phone on the tailnet for a final hands-on check | RV-14, AG-3, AG-7 |

## For the user to verify

GitHub, GitLab and Jira are checked by the user, in the finished app, with their own accounts. Agents never connect to them. Steps are added here as each part is ready.

| Criterion | Steps | Result |
| --- | --- | --- |
| RV-1 RV-10 RV-15, once the review screens are merged | 1. Create a token. GitHub classic: `repo`, `read:org`; or fine-grained: Pull requests write, Contents and Commit statuses read, organization Members read. GitLab: `api`. 2. Save it under Connections, check it, add a sandbox project. 3. Have someone request your review, directly and through a GitHub team, and look at the list. 4. Comment on a line, a range, a file and the whole change, then submit; approve another change. 5. Check the lines on GitHub or GitLab, and that nothing is doubled. 6. Push a commit before submitting: it must refuse. | |

## Tasks

Status: `ready`, `waiting`, `building`, `verifying`, `parked`, `merged`. Slices replaced the original 36 small tasks on 2026-12-28 to save usage; the criteria are unchanged.

| ID | Slice | Criteria | After | Status |
| --- | --- | --- | --- | --- |
| T01 | Monorepo, checks, empty hub and web apps | | | merged |
| T02 | Proof: live Claude through headless herdr to a browser | | T01 | merged |
| T03 | Design tokens, base components, gallery | SY-8 | T01 | merged |
| S1 | App you can log into: ports and contracts, databases, login, secrets, audit log, shell, workspaces | WS-1 to WS-4, SY-1 SY-6 | T03 | merged |
| S2 | Machines, projects, rules and skills | MA, WS-5, SK | T02 S1 | merged |
| S3 | Changes list, GitHub and GitLab, diff viewer, review by hand, submit; desktop and mobile | RV-1 RV-8 to RV-16 RV-18 | S1 | building |
| S4 | AI review, findings, follow-ups, ticket coverage | RV-2 to RV-6 RV-17 | S2 S3 | waiting |
| S5 | Agents: runtime, list, terminal, mobile controls, worktrees, "Fix this" | AG-1 to AG-6 AG-8 RV-7 | S2 S3 | waiting |
| S6 | Day: Jira, tickets, timer, worklogs, blockers, risks, waiting on, quick add, Today | DY | S1 | waiting |
| S7 | Install as an app, notifications, Docker, Tailscale HTTPS, backup, export | SY-2 to SY-5 AG-7 WS-6 | S5 S6 | waiting |
| S8 | "Later" list, failure drills, accessibility, performance, security, guides, final audit | SY-7 to SY-9 and all | S7 | waiting |

## Later

Small things that didn't block a merge.

- `scripts/check-references.ts`: check "allowed" before "deeper" so the advice is right.
- `HUB_HOST` accepts any address (S7 must enforce SY-2).
- HEAD responses report content-length 0.
- Any tailnet device can trigger the global login delay.
- A database locked by another process freezes the hub for about 5 s, then gives a 500.
- Workspace names accept text-direction control characters. A missing request body gives a technical message.
- Machines: ssh processes can stay 5 to 10 s after the hub stops while a machine sleeps; folder names with newlines or tabs show as broken suggestions; shared-library edits have no audit entry; on macOS, read-only Claude auth check cannot see Keychain-only OAuth tokens without `.credentials.json`.
- The main web bundle is still 588 kB after splitting by page.
- The start page opens Connections; it should open Reviews, and later Today.
- Files without lines show "Changed since you looked" after any new commit.
- S7 must set `HUB_ORIGIN`. Jira site and email, and self-hosted GitLab addresses, belong to connections (S3, S6).
- Switching workspaces while on `/w/:wsA/reviews/:changeId` navigates to `/w/:wsB/reviews/:changeId` (404) instead of `/w/:wsB/reviews`.

## Criteria

Status: `open`, `needs-live`, `user-check`, `passed`. Add a row when work on a criterion is verified. One without a row is `open`.

| ID | Status | Evidence |
| --- | --- | --- |
| WS-1 to WS-4 | passed | 5057bcd: independent verifier used and attacked a running hub at 03b746d; e2e 90 pass on the merged code |
| SY-1 | passed | Same. The one defect, an old login surviving a password change or reset, was fixed; the orchestrator repeated the attack on the merged code: 0 of 16 rounds left a live session. Real passkey devices not tested |
| SY-6 | open | Works for workspace, connection, project, machine, and library changes (including failed sync/import); outside review/Jira/agent actions still to come |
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
