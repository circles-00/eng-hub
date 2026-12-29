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

## Part 2

**Branch:** `task/S18-mcp-part-2`, in `.claude/worktrees/s18-mcp-part-2`. Part 1 is merged (`9e81c8d`); its choices are in decision 0020.

### Findings as a to-do list

- A tool gives the open findings of the change that a branch belongs to. An agent of the hub is matched by its own worktree and change, a terminal by the repository's address and branch that the caller names. If nothing or more than one matches, say so and don't guess.
- The agent marks a finding "fixed, please check", with a short note. That is a mark of its own beside the finding's state. Closing, dismissing, posting or replying stays with the user, and no tool can do it.
- In the review, such a finding shows who marked it, when and the note, and the user can accept it or say that it isn't fixed. Findings that the user already closed can't be marked. New commits or a new review must not lose the mark or show it at the wrong finding.
- The text of findings was written by others or by a model: keep it marked as untrusted.

### Asking the user

- A tool asks one question, with up to four choices or free text, and waits. The question shows in the app where questions of agents show today, names the connection or agent that asks, and sends the notification of S7. The answer goes back as the tool's result.
- Read the current docs, and test with the installed versions, how long a call may wait in Claude Code and Codex, and in agy for terminals. Use what keeps the call alive if the protocol has it. If time runs out, the tool says that there is no answer yet and gives an ID, and a second tool asks for the answer later. An answer that comes late must not be lost.
- A question ends when it is answered, when the user dismisses it, when its connection is revoked or its agent ends, and after a day. A limit on open questions per connection keeps a runaway agent from flooding the phone.
- The question is written by a model: show it as plain text, never as a link to press or as something from the hub itself, and never ask for passwords there. Say in the tool's description that secrets don't belong in it.
- The notification must not carry the question's text if the ones of today don't carry such text.

### Traps

- Everything of part 1 still holds: isolation test for every tool and route, audit, archived workspaces read only, nothing leaves the hub, nothing in a log.
- The endpoint has no sessions, and `maxSubscriptions` is 0, so that a revoked token has nothing left open. A waiting call is something open: revoking must end it at once. A hub restart must not lose a question.
- The next free workspace migration is `0013`. S13 is built at the same time, in the agent page's terminal and in notifications: keep changes to shared files small, and S13 takes no workspace migration.
- `docs/DESIGN.md`. No new buttons in headers.

### Proof to return

As in part 1, and: a real client that waits, is answered in the browser and gets the answer; the same with a restart of the hub in between, a revoked token, no answer, and a late one.
