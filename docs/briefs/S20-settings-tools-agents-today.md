# S20: Settings Architecture, Tool Detection & Usage, Agent Modes/Directories, Review Scroll Fix, Calendars & Reworked Today

**Worktree:** `/home/darknet/CodingProjects/personal/eng-system/.claude/worktrees/agy-settings-agents`  
**Branch:** `task/agy-settings-agents`  
**Assigned workspace migration:** `0014` (per `docs/PROGRESS.md` — Claude holds workspace `0013` for S18 part 2 and hub `0004` for S13; no hub migration used here).

---

## Live Progress Tracker

- [x] **T0. Worktree & Requirements Tracking**
  - [x] Create isolated worktree `.claude/worktrees/agy-settings-agents` from `build`
  - [x] Capture all user requirements and technical plan in this tracking file
- [x] **T1. Bug Fix: Review Page Horizontal Scroll**
  - [x] Eliminate horizontal scrollbar on the review page (`DiffView` / `diff.module.css` / `review-page.module.css`) when `Wrap long lines` is active (`100cqw` vs vertical scrollbar gutter overflow)
  - [x] Ensure overview, PR comments, markdown tables, and file headers never cause outer horizontal scroll in either wrap or unwrapped mode
  - [x] Add regression coverage verifying `scrollWidth <= clientWidth`
- [x] **T2. Bug Fix & Feature: Coding Tool / Harness Detection, Keyring/D-Bus Sign-in & "Fix with an agent" CTA**
  - [x] Expand binary discovery (`packages/machines/src/shell.ts` & `packages/review-tools/src/survey.ts`) to cover `~/.gemini/antigravity-cli/bin`, `~/.cargo/bin`, `~/.local/share/pnpm`, `~/.cursor/bin`, `~/.pi/bin`, XDG `nvm`/`fnm` paths, `~/go/bin`, `/snap/bin`, Flatpak exports, plus non-interactive login shell `$SHELL -lic` PATH fallback so installed harnesses are never falsely marked "Not installed"
  - [x] Pass `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS` (`unix:path=/run/user/$uid/bus` when socket exists) over SSH so keyring-backed tools (`agy`, `claude`, `codex`, etc.) are properly detected as signed in (`agy login --status`), list models (`agy models`), report usage (`agy usage --json`), and run as agents
  - [x] Separate general `signedIn` status (works with keyring for Agents, Models, Usage) from sandboxed review file-token requirement (`canReview`), giving accurate guidance (`DBUS_SESSION_BUS_ADDRESS= agy login`) instead of falsely reporting `Antigravity is not signed in`
  - [x] Add **"Fix with an agent"** CTA button wherever a machine readiness check, coding tool check, AI review dialog, or usage panel surfaces an issue — opening Start Agent pre-filled with that machine and a targeted fix prompt
- [x] **T3. Database Migration `0014`, Contracts & Core Ports**
  - [x] Workspace migration `0014` (`0014_settings_usage_calendars.sql`):
    - Workspace agent defaults (`agent_settings`: default location mode `directory` vs `project` with `directory` default, default directory path, default tool, per-tool model & permissions defaults, default work mode `work` vs `plan`, commit/PR policy `commit_only` | `pr_on_approve` | `auto_pr`)
    - Support `agents` running in a standalone `directory` (`projectId` nullable on `agents` / `startAgentRoute`, storing `folder`)
    - Cached tool usage snapshots (`tool_usage`: per machine & tool quota/usage metrics, status, checkedAt, refresh interval setting)
    - Calendar connections & cached events (`calendars` + encrypted URL/credentials in `SecretStore`, `calendar_events` cache, sync status & interval)
  - [x] Include new workspace settings (excluding secrets/tokens) in workspace export/import (`WS-6`)
- [x] **T4. Collapsible Left Navigation & Multi-Page Settings UI/UX**
  - [x] Support collapsible navigation groups and expandable sub-items (for **Settings**) in `packages/ui/src/app-shell.tsx` and `apps/web/src/shell/shell.tsx`, persisted in `localStorage`, auto-expanded on active child route, accessible on desktop, compact sidebar, and mobile `More`
  - [x] Split Settings into clean, focused sub-pages:
    - `/w/$workspaceId/settings` — **General** (Workspace name & colour, Notifications, Connected terminals, Export, Archive)
    - `/w/$workspaceId/settings/agents` — **Agent defaults** (Default location `Directory` vs `Project` with configurable default directory, default working mode `Work` vs `Analyse & plan`, commit/PR behaviour, default tool, and **per-tool Tabs** for default Model & Permissions)
    - `/w/$workspaceId/settings/reviews` — **AI reviews** (Default review tool + **per-tool Tabs** so each harness — Claude Code, Codex, Antigravity — has its own dedicated config tab instead of a `"Tool to configure"` dropdown)
    - `/w/$workspaceId/settings/usage` — **Tool usage** (Detected harnesses across machines, quota/allowance meters & details, DB-cached results, auto-refresh interval selector, manual **Refresh** button, and **Fix with an agent** CTA on errors)
    - `/w/$workspaceId/settings/integrations` — **Integrations** (Calendar integrations for Outlook / Google / Apple / ICS & CalDAV feeds with sync status & test/refresh, alongside quick links/overview of GitHub, GitLab & Jira connections)
- [x] **T5. Start Agent Dialog: Directory Mode (Default), Configurable Defaults, Work vs Plan/Analyse Modes & Prompts**
  - [x] Choose **Directory** (selected by default!) or **Project** when starting an agent (from Tickets like `/w/:ws/tickets/COG-2570`, Agents page, Today, or Fix CTAs)
  - [x] Directory picker/input pre-filled with the configured default directory (with folder quick-picks on the selected machine and optional git worktree checkbox)
  - [x] Pre-fill Tool, Model (`ModelFields` with real model choices), Permissions ("What it may do"), Mode, and Commit/PR rule from saved workspace Agent Settings
  - [x] **Mode of working** selector (`Work` vs `Analyse & plan`):
    - **Work mode prompt**: Follow `AGENTS.md` (and `CLAUDE.md`) rules, implement cleanly, run relevant checks, strip unnecessary/redundant code comments at the end, and obey commit/PR setting (commit locally without PR by default, or PR on approve / auto-PR as configured)
    - **Analyse & plan mode prompt**: Read `AGENTS.md` and inspect relevant code + ticket, explain the ticket clearly so the user understands what matters, highlight affected files, risks, and a concise plan — strictly concise, no filler, not over-verbose, only important details, no unasked code edits
- [x] **T6. Tool Usage Probes & Caching Service**
  - [x] Collect usage/allowance per detected harness on online machines (`agy usage --json`, Codex local session rate-limit/usage snapshot, Claude Code local usage/account snapshot) without exposing secrets
  - [x] Persist in workspace DB, auto-refresh on configurable interval, and support on-demand Refresh
- [x] **T7. Calendar Integration & Reworked Today Page**
  - [x] Implement ICS / Outlook published calendar & CalDAV calendar sync (handling VEVENTs, recurring `RRULE`/`EXDATE`, Windows & IANA timezones, all-day events, and Teams/Meet/Zoom meeting join URLs)
  - [x] Surface **PR activity you must not miss**: comments and requested changes on your open GitHub/GitLab PRs/MRs, failing checks or merge conflicts on your PRs, and newly updated PRs awaiting your review
  - [x] Rework **Today** (`/w/$workspaceId/today`) into a high-signal daily dashboard conforming strictly to `docs/DESIGN.md`
- [x] **T8. Verification, Design Review & Merge Prep**
  - [x] Run Biome lint/format, TypeScript `tsc`, `depcruise` + reference checks, and affected unit/contract tests (263/263 unit + isolation tests passed)
  - [x] Build web + UI gallery and run affected Playwright e2e suites across mobile (390×844), tablet (820×1180), and desktop (1440×900) in light & dark themes (63/63 targeted browser tests passed)
  - [x] Dry-run migration `0014` on a throwaway copy of `data/` (after `0013` order check: both `hu34wy8pi42e` and `nk3huquf4asi` migrated `14→15` with `integrity_check: ok` and all 25 existing user tables preserved identically) before merging to `build`

---

## Detailed Requirements Reference (From User Prompts)

1. **Tabbed Per-Agent/Tool Config:** Replace single-dropdown tool config with tabs so each agent/harness (`Claude Code`, `Codex`, `Antigravity`) gets its own clean tab & configuration panel.
2. **Harness Detection & Keyring Bug + Fix CTA:**
   - Fix `agy` reporting `"Antigravity is not signed in on darknet.local. Run agy login there, sign in, and try again. One that the system's keyring keeps can't be used for reviews."` when signed in.
   - Fix installed harnesses reporting `"Not installed"` over SSH due to non-login PATH differences.
   - Add a **"Fix with an agent"** CTA whenever any machine/tool problem appears, opening an agent session with a prompt to fix the problem.
3. **Ticket & General Start Agent Enhancements:**
   - On Start Agent (including from a ticket like `/w/:ws/tickets/COG-2570?site=...`), allow choosing **Directory** or **Project**, with **Directory selected by default** and a **configurable default directory** in settings.
   - Configurable default tool, model, permissions ("What it may do"), working mode, and PR policy in settings.
   - Two working modes:
     - **Work**: starts working directly with an improved prompt instructing the agent to follow `AGENTS.md` rules, remove unnecessary code comments at the end, and commit locally without PR (configurable: commit without PR / PR on approve / auto PR).
     - **Plan / Analyse**: prompt instructs the agent to analyse the ticket, understand it, and help the user understand it clearly — concise, not over-verbose, keeping only important points without overly detailed prose.
4. **Collapsible Left Navigation & Expanded Settings Pages:**
   - Expand Settings across multiple pages and make navigation collapsible in the left sidebar so growing configurations stay organized and clean.
5. **Review Page Horizontal Scroll Bug:**
   - Remove the unwanted horizontal scrollbar on the review page (center pane).
6. **Connected Tool / Harness Usage Page:**
   - Settings page showing usage/quota of each connected & detected tool/harness (`Claude Code`, `Codex`, `Antigravity`, etc.), cached in DB, refreshing on an interval and on manual button press.
7. **Reworked Today Page + PR Requested Comments + Outlook/Calendar Integration:**
   - Add requested changes & new comments on GitHub/GitLab PRs/MRs and other important events ("something that happened that I don't want to miss") to Today with useful CTAs.
   - Rework Today UI/UX to be genuinely useful every day.
   - Add Calendar integration (Outlook Calendar and other calendars via ICS/CalDAV feeds) configurable under Settings -> Integrations, and surface today's schedule on Today.
8. **Multi-Agent Coordination:**
   - Follow `"Two orchestrators at once"` in `docs/PROGRESS.md`: work strictly in `.claude/worktrees/agy-settings-agents`, do not clash with Claude's S18 part 2 (`0013`) or S13 (hub `0004`), and use workspace migration `0014`.
