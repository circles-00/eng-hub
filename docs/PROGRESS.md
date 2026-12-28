# Progress

Kept by the orchestrator. Rules are in `BUILD.md`.

**Milestone:** 0. **Now running:** T02 (builder), T03 (builder). **Last pass:** 2026-12-28.

## Needs the user

Work continues on everything else while these are open.

| ID | What | Unblocks |
| --- | --- | --- |
| U1 | Second laptop: on Tailscale, SSH enabled, herdr and Claude installed and logged in. The hub's public key gets added once T10 provides the setup command. | MA-6 and the two-machine part of M0 |
| U4 | HTTPS certificates enabled for the tailnet in the Tailscale admin page | SY-2, SY-3, AG-7 |
| U5 | A phone on the tailnet for a final hands-on check | RV-14, AG-3, AG-7 |

## For the user to verify

GitHub, GitLab and Jira are checked by the user, in the finished app, with their own accounts. Agents never connect to them. Steps are added here as each part is ready.

| Criterion | Steps | Result |
| --- | --- | --- |

## Tasks

Status: `ready`, `waiting`, `building`, `verifying`, `failed`, `parked`, `merged`.

| ID | Task | Criteria | Main paths | After | Status |
| --- | --- | --- | --- | --- | --- |
| **M0** | **Foundation and proof** | | | | |
| T01 | Monorepo, checks, dependency rules, test setup, empty hub and web apps | | root, all packages | | merged |
| T02 | Prove live Claude through headless herdr to a browser terminal, on this machine then over SSH; record findings in `docs/decisions/` | AG-3 | `agent-runtime`, `machines` | T01 | building |
| T03 | Tokens and base components, with a page showing every component and state | SY-8 | `ui` | T01 | building |
| T04 | Ports, contracts and fakes with shared contract tests | | `core`, `contracts`, `testing` | T01 | ready |
| **M1** | **Workspaces and machines** | | | | |
| T05 | Hub and workspace databases, migrations, isolation tests | WS-2 SY-5 | `db` | T04 | waiting |
| T06 | Login, passkeys, sessions, origin checks | SY-1 | `hub/auth`, `web/auth` | T05 T03 | waiting |
| T07 | Encrypted secrets, connections, audit log | WS-3 SY-6 | `db`, `hub/connections` | T05 | waiting |
| T08 | App shell, workspace switching, desktop and mobile navigation | WS-1 WS-4 | `web/shell`, `hub/workspaces` | T06 | waiting |
| T09 | Discovery, SSH executor, host key pinning, online state | MA-1 MA-2 MA-6 | `machines` | T02 T04 | waiting |
| T10 | Machines screen, readiness, setup command | MA-2 MA-3 MA-4 MA-5 | `web/machines`, `hub/machines` | T08 T09 | waiting |
| T11 | Projects and repository suggestions | WS-5 | `web/projects`, `hub/projects` | T10 | waiting |
| T12 | Rules and skills library, sync to machines, import | SK-1 to SK-5 | `web/library`, `hub/library` | T10 | waiting |
| **M2** | **Review** | | | | |
| T13 | Diff parsing, word changes, anchoring and re-anchoring | RV-4 RV-12 | `diff` | T04 | waiting |
| T14 | GitHub and GitLab adapters | RV-1 RV-9 RV-10 RV-11 | `forge` | T04 T07 | waiting |
| T15 | Jira adapter | DY-1 DY-2 DY-5 | `jira` | T04 T07 | waiting |
| T16 | Changes list and local branches | RV-1 | `web/reviews`, `hub/reviews` | T11 T14 | waiting |
| T17 | Diff viewer, desktop, including large changes | RV-8 RV-13 | `web/diff-viewer` | T13 T16 | waiting |
| T18 | Review engine: worktree, Claude run, jobs, ticket coverage | RV-2 RV-3 RV-4 RV-9 | `claude`, `core/review` | T09 T12 T13 T15 | waiting |
| T19 | Findings, triage, follow-up threads | RV-5 RV-6 | `web/findings`, `hub/reviews` | T17 T18 | waiting |
| T20 | Drafts, submit screen, partial failure, new commits | RV-10 RV-11 RV-12 | `web/submit`, `hub/reviews` | T19 | waiting |
| T21 | Mobile review flow | RV-14 RV-13 | `web/reviews`, `web/diff-viewer` | T20 | waiting |
| **M3** | **Agents** | | | | |
| T22 | Complete runtime: start, watch, reconnect, survive restarts | AG-1 AG-2 AG-5 | `agent-runtime`, `hub/agents` | T02 T09 T12 | waiting |
| T23 | Agents list and terminal, desktop | AG-2 AG-3 | `web/agents` | T22 | waiting |
| T24 | Mobile terminal, prompt box, key buttons | AG-3 AG-4 | `web/agents` | T23 | waiting |
| T25 | Worktrees, agent changes in review, "Fix this" | AG-6 AG-8 RV-7 | `web/agents`, `hub/agents` | T20 T23 | waiting |
| T26 | Installable app and notifications | SY-3 AG-7 | `web/pwa`, `hub/notify` | T22 | waiting |
| **M4** | **Day** | | | | |
| T27 | Tickets list and ticket page | DY-1 DY-2 | `web/tickets`, `hub/tickets` | T15 T08 | waiting |
| T28 | Timer, entries, totals, Jira worklogs | DY-3 DY-4 DY-5 | `core/time`, `web/time` | T27 | waiting |
| T29 | Blockers, risks, waiting on, quick add and `⌘K` | DY-6 | `core/tracking`, `web/quick-add` | T27 | waiting |
| T30 | Today, and the all-workspaces view | DY-7 DY-8 | `web/today`, `hub/today` | T28 T29 T23 T16 | waiting |
| **M5** | **Ready to live with** | | | | |
| T31 | Docker, Tailscale HTTPS, network binding | SY-2 SY-4 | `deploy/` | T26 | waiting |
| T32 | Backup, restore, workspace export and import | SY-5 WS-6 | `db`, `hub/backup` | T30 | waiting |
| T33 | Failure drills: machine, forge, Jira, hub and network | SY-7 AG-5 MA-6 | tests, fixes | T31 | waiting |
| T34 | Accessibility and performance pass over every screen | SY-8 RV-13 | `web`, `ui` | T30 | waiting |
| T35 | Security review and fixes | SY-1 SY-2 WS-2 WS-3 | all | T31 T32 | waiting |
| T36 | Guides, tested from scratch | SY-9 | `docs/guides` | T35 | waiting |

## Criteria

Status: `open`, `needs-live`, `user-check`, `passed`. Add a row when work on a criterion is verified. One without a row is `open`.

| ID | Status | Evidence |
| --- | --- | --- |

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
