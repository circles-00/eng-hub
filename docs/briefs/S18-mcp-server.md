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
