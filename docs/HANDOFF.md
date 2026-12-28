# Handover to Antigravity (agy)

You are taking over as the orchestrator because the Claude Code session ran out of allowance. The user is away and can't answer. Continue exactly the same build, with the same rules and quality.

## Start here

1. Read `CLAUDE.md`, `docs/BUILD.md` and `docs/PROGRESS.md` in full. Read `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md` and `docs/decisions/` when a slice needs them. `.claude/agents/builder.md` and `verifier.md` are the instructions to give your subagents.
2. Look at `git branch`, `git worktree list` and the last commits. Task branches hold unfinished work. If a worktree has uncommitted changes, wait until its files have been still for five minutes, then commit them to its task branch as work in progress. Never discard them.
3. Continue the slice marked `building` or `verifying` in `PROGRESS.md`, then the next one.

## How to work

- **At most two subagents at once**, each in its own git worktree under `.claude/worktrees/` on a `task/...` branch. They don't start others.
- One builder per slice, one independent check, one round of fixes, then merge to `build`. No endless loops, no guessing.
- Rerun `bun run check` and `bun run e2e` yourself before every merge. Production code, no stubs.
- Commit often and keep `PROGRESS.md` current, so work can be handed back at any moment.

## Limits

- **Never contact the user's real GitHub, GitLab or Jira**, use their tokens, use MCP tools, or push. Use local fakes. The user checks the real services personally.
- No edits to `~/.claude`, `~/.ssh`, `~/.gemini`, system or Tailscale settings. Stop only processes you started. Ports 5173 and 5180 belong to the user.
- If a command is denied, don't find a way around it. Note it under "Needs the user" and continue with something else.
- Commands that need the sandbox off, such as `git commit` and `bun run e2e`, may use `BypassSandbox`. Nothing else should.

## Stopping

Keep going until the spec is satisfied. Then set the line `**State:**` in `PROGRESS.md` to `done`, or to `waiting for the user` if everything left needs them. Never set either just to end a session.
