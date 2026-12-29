# AGENTS.md

Instructions for coding agents working in this repository. See `CLAUDE.md` and `docs/` for full project context.

- `bun run check` and the affected browser tests must pass before anything is called done. `docs/BUILD.md` says which are affected, and when all of them run.
- Read current docs for a library or CLI before using it. Don't rely on memory.
- herdr is a hidden engine. It never shows in the interface or outside `packages/agent-runtime`.
- Report what was actually seen working. If something was not run, say so.
- Never use em dashes or double hyphens in prose, docs, UI copy, or responses (CLI flags like `--build` are fine).
