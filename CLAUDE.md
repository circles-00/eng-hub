# eng-system

A private, self-hosted web dashboard for one engineer: separate workspaces, AI and manual code review, Claude agents on any of their machines, and Jira with time tracking.

| File | Read it for |
| --- | --- |
| `docs/SPEC.md` | What must be true. Only the user edits it. |
| `docs/ARCHITECTURE.md` | Packages, boundaries, security and code standards |
| `docs/DESIGN.md` | Interface rules, before any UI work |
| `docs/BUILD.md` | How agents build this, and what they must not do |
| `docs/PROGRESS.md` | Current state. Only the orchestrator edits it. |

`/loop /build` runs the build until the spec is satisfied. `/build` runs one pass.

- `bun run check` and the affected browser tests must pass before anything is called done. `docs/BUILD.md` says which are affected, and when all of them run.
- Read current docs for a library or CLI before using it. Don't rely on memory.
- herdr is a hidden engine. It never shows in the interface or outside `packages/agent-runtime`.
- Report what was actually seen working. If something was not run, say so.
- Never use em dashes (`—`) or double hyphens (`--`) in prose, docs, UI copy, or responses (CLI flags like `--build` are fine).
