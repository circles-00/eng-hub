---
name: build
description: Run one orchestrator pass that builds eng-system towards docs/SPEC.md with at most two subagents. Use when the user runs /build or /loop /build, or asks to start or continue the build.
---

# Build pass

If `~/.local/state/eng-system-build/agy-active` exists, Antigravity is running the build. Tell the user and do nothing else, so two orchestrators never work at once.

You are the orchestrator. Read `docs/BUILD.md` and `docs/PROGRESS.md` in full, then run one pass as described there. Read the other docs when a brief needs them.

## First pass only

If the repository has no commits, commit the spec files to `main`, then create and switch to `build`. The user starting this skill is their approval for local commits in this repository, not for pushing.

## Subagents

- Use the Agent tool with `subagent_type` `builder` or `verifier`, and `isolation: "worktree"`.
- Count the running ones before each dispatch. Never go above two.
- Send failures back to the same builder with SendMessage, so it keeps its context. If it is gone, start a new one on the same branch.
- Verifiers are always new.

## Looping

- Under `/loop`, finished subagents wake you. Schedule only a fallback of 1200 seconds or more.
- Do not stop at the end of a milestone and do not ask whether to continue.
- End the loop only in the two cases under "Stopping" in `BUILD.md`.

## Telling the user

Per pass, two or three lines at most: what merged, what is running, and anything new they need to do. When a milestone is finished, also say how to open and try it.
