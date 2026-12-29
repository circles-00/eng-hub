# S10: rules, skills and profiles per project

**Criteria:** SK-6, and RV-17 and RV-19 where they speak of the library. Read them in `docs/SPEC.md`; SK-1 to SK-5 must stay true.
**Branch:** `task/S10-project-library`, in `.claude/worktrees/s10-project-library`. Merge `build` into it first, then `bun install`.

## Goal

A project follows its workspace's rules, skills and agent profiles, and can differ item by item:

- **Replace** a workspace item with its own version, **add** one of its own, or **switch one off**. This also holds for shared items the workspace switched on.
- Everything it doesn't change keeps following the workspace, also when the workspace changes later. Store only the differences, never a copy of the rest.
- The project shows what it changes and what it inherits. Going back to the workspace's version is one action.
- AI reviews, follow-ups, and every agent that works in a project ("Fix this" and "Fix conflicts" too) use that project's result, for Claude, Codex and agy alike. Nothing from another project or workspace reaches them. An agent without a project uses the workspace's.

## Decide, and write down as a decision in `docs/decisions/`

- What happens to a project's replacement when the workspace renames or deletes the item it replaces. Losing the user's text silently is not acceptable.
- How two projects on one machine and in one workspace get different libraries at the same time, including while an agent of the other project is running.

## Traps

- One function computes a project's result, and everything uses it. Find every place that reads the workspace's library today, the default conflict rules included.
- Files are synced to machines. A sync for one project must not change or remove the files a running agent of another one reads.
- The next free workspace migration is `0011`. The user has real data: test it on a database of the previous version that has rows in it. Never open or copy the user's `data/`; the orchestrator does that before merging.
- Workspace export and import (WS-6, merged in S7) must include the new data, and so must the isolation test for every new route.
- Changes are written to the audit log like the workspace's own.
- The project page must stay calm. The user complained of crowded headers: put this where one would look for it, without another row of buttons.
- `packages/contracts` may be extended for this. Don't change what is there; if you must, stop and say so.
- S16 is being merged meanwhile. It touches `apps/web/src/agents/`, `packages/agent-runtime/src/conversation/` and `packages/core/src/agents/agents.ts`. Keep your changes there small.

## Proof to return

- `bun run check`, and the affected browser tests by name, with what they showed.
- Screenshots you looked at, at 390, 820 and 1440 px, light and dark: a project that inherits everything, one with each kind of change, and long names.
- What reached the tool for two projects with different libraries, for a review and for an agent.
- What was not run for real.

Obey the limits in `docs/BUILD.md`. In particular: never touch the user's herdr sessions or `~/.claude`, never push, and no contact with the real GitHub, GitLab or Jira. Stop only processes you started. Run heavy test suites one at a time, because another one may be running. Commit working steps as you go.
