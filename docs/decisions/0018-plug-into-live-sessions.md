# 0018: The web interface plugs into live sessions

Date: 2026-12-28. Status: accepted by the user, proven on one laptop. Replaces the engine of 0003 and 0015 once S12 is merged.

**Question.** The user wants one web interface for Claude Code, Codex and Antigravity (`agy`), with the terminal as a fallback, for agents that go on when the page or the hub is gone, and for sessions started elsewhere too.

**Decision.** Each agent is the tool's own terminal program, kept by `herdr-core` (`hc`). The hub never is its parent. It reads the conversation from beside the session, and writes into the session. Nothing has to be switched: the terminal shows the same session.

| | Read the conversation | Checked with |
| --- | --- | --- |
| Claude Code | `<config>/projects/*/<session id>.jsonl` | 2.1.358 |
| Codex | `codex app-server`: `initialize`, then `thread/read` with `includeTurns` | 0.180.0 |
| Antigravity | `agy acp`: `initialize`, then `session/load`, which repeats the conversation as updates | 1.6.4 |

For all three: the state comes from `events.subscribe`, text goes in with `terminal.send`, answers with `terminal.keys`, and the terminal is `terminal.attach`.

## Seen working

- With each tool alive in `hc`: a message sent from outside, a command run, and the conversation read back with messages and tool calls.
- Claude and Codex stopped for an approval, and it was answered from outside. `hc` reports `blocked` with `kind: permission`; Claude also names the command, Codex doesn't, so its question is read from the screen.
- `agy` ran in auto mode, so its approval in a terminal was **not** seen. Over `acp` it was.

## Considered: running the tools in their structured modes

`claude -p` with `stream-json`, `codex app-server` and `agy acp` also work, stream word by word and give approvals as data. Conversations moved from there to the terminal and back for Claude and `agy`. A Claude process kept by `hc` with its input and output in files outlived a killed reader in the middle of a turn. Not chosen, because such an agent has no terminal of its own, sessions started elsewhere couldn't join, and moving between the two stops the agent.

## What the adapter must do

- **Type only into a session that is known to be ready.** Codex showed its update screen, and the Enter after a message accepted the update. Start Codex with `-c check_for_update_on_startup=false`. `hc` gives Codex no status until its first turn, and `terminal.send` then doesn't say whether it started.
- **Always pass what the agent may do**, also when resuming. Without it, Claude and `agy` came up in auto mode.
- **Trust questions** come before the first prompt. Codex takes `-c projects."<folder>".trust_level="trusted"` for one run.
- `codex resume` takes only `on-request` and `never` for approvals; `app-server` also takes `untrusted`.
- The model in the user's Codex config may not work with their account. Offer those of `model/list`.
- `hc` puts `<hc from="…">` around text sent from inside one of its terminals. The hub must not send as one, and the reader takes the tag off.

## Not tested

Reading while a turn is being written, very long conversations, `hc` over SSH and on macOS, two programs reading one `agy` conversation for hours, and Windows machines. `hc` is 0.1.22 and Apache-2.0, so pin the oldest version that works.
