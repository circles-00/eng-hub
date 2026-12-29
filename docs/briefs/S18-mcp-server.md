# S18: MCP server for eng-system

The idea, its first tools and its safety rules are in `docs/PROGRESS.md` under "MCP server for eng-system (S18)". This file holds what the user chose to add on 2026-12-29. Not in SPEC yet: only the user edits it.

## Chosen by the user

1. **Findings as a to-do list.** An agent reads the open review findings for its branch, fixes them, and marks each one "fixed, please check". It can't close, dismiss or post one: the user decides that.
2. **Ask the user a question.** An agent in any terminal sends a question to the app and the user's phone, and waits for the answer. Today only sessions that the hub can see do that.
3. **Standup summary.** What was done yesterday, what is next and what is blocked, from time entries, tickets and reviews.
4. **The user's rules everywhere.** An ordinary terminal session can load the project's rules and skills from the app. Needs S10.

## Offered, and not chosen

One call for the current context, proposed time entries at the end of a session, and handover notes. Don't build these unless the user asks.

## To settle before building

- 1: how a session is matched to a branch and its change, and what "fixed, please check" looks like in the review.
- 2: how long a tool call may wait in Claude Code, Codex and agy, and what the agent gets when nobody answers. Check their docs. The phone needs the notifications of S7, which need HTTPS (U4).
- 4: whether each tool loads rules through MCP by itself, or has to be told to. Check their docs. The user's own `~/.claude` is never edited (SK-4).

## Part 1, build this first

**Branch:** `task/S18-mcp-server`, in `.claude/worktrees/s18-mcp-server`.

- **Server.** The hub serves MCP over HTTP on an address of its own, using the official TypeScript SDK if its current docs show that it fits Bun and this hub, and the existing `packages/core` functions. Tools are thin: no rule, check or audit entry is written a second time.
- **Connections.** In a workspace's settings the user makes a connection, names it, and gets a token once, with the exact command to add it to Claude Code, Codex and agy (from their current docs or help). The list shows when each was last used, and revokes it at once, also for an open session. Only a hash of the token is stored.
- **Tools that read:** find and read tickets, the running timer, time entries, blockers and waiting on, changes that wait for review, findings of a change, the standup summary (yesterday, next, blocked), and the rules and skills of a project (`itemsInUse`, S10) with the workspace's as the default.
- **Tools that write, only in the hub:** log time, start and stop the timer, add and resolve a blocker or something waited on. Nothing here reaches Jira, GitHub or GitLab, and nothing starts an agent or a review.
- **Agents started by the hub** get this server and no other, for their own workspace, with a token that ends with the agent. AI reviews and follow-ups keep having none.

### Traps

- The token is all that separates workspaces here: one of workspace A gives nothing of B, not even that it exists. Add every tool to the isolation test. A web session cookie must not open the MCP address, nor a token the web API.
- Check `Origin` and `Host` as the MCP specification asks, limit body size and failed attempts, and never log a token. A token must not end up in a process list, a repository or a worktree when an agent is started: decide how each tool gets it, and write that down.
- Text from tickets, findings and comments was written by others. Mark it as such in what the tools answer.
- Decisions 0015 and 0018 say that agents have no MCP servers, and code and tests enforce that. Change them to "only ours", and prove that a server configured by the user or a repository still doesn't start.
- Write the choices down as a new decision. The next free workspace migration is `0012`. Workspace export leaves tokens out, and an import says that connections have to be made again.
- `docs/DESIGN.md` for the screen. It belongs with the settings, without new buttons in any header.

### Proof to return

- A real MCP client (the SDK's, and `claude` with `--strict-mcp-config` in a throwaway home if it can list tools without spending usage) that lists and calls the tools against a hub with throwaway data.
- What was seen for a revoked token, a wrong one, and one of another workspace.
- Screenshots at 390, 820 and 1440 px, light and dark. What was not run for real.

Part 2, later: findings as a to-do list, and asking the user a question.
