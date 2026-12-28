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

## Seen while building S12

- `agy` asked for approval in its terminal, and it was answered from outside.
- Reading in the middle of a turn works for all three. Another process calls a Codex turn under way `interrupted`, so what the agent does now decides. `agy acp` keeps what it read once, so each look takes a new process (about 1 s).
- Codex says "thread not loaded" before the first turn. After `/clear` it holds the old lock for about a minute, and after `/resume` too: the lock that was opened last is the conversation on screen. It can open a second one of its own in the same moment as the first, and then the lower ID is the one.
- Codex keeps one turn through a run of questions, and only the line "You approved…" above tells two equal ones apart. Claude counts a turn for each. The hub names each question itself, and takes nothing more after an answer until the screen moved on.
- A `!` in front runs the rest in the shell at once in Claude and Codex, also when it is pasted, so the hub refuses such a prompt. `agy` takes it as text. No other sign that was tried switches a mode.
- At the end of a prompt, `@file` or `$skill` can open a list that takes the Enter, and then `terminal.send` says `started: false`. A space behind it closes the list. Local commands such as `/status` say `false` too.
- **No MCP servers:** Claude has its strict empty config. Codex gets every configured server switched off for the run, and `apps` and `plugins` disabled; the adapter checks the result and refuses to start otherwise. `agy` has no such switch: a deny rule refuses every call, but the server processes still start.
- **Rules and skills:** a plugin folder for Claude, `developer_instructions` for Codex, and an added folder with `AGENTS.md` for `agy`.
- Another mode or model means ending the tool and resuming its conversation, because no tool takes them in a way that can be checked. The hub offers it only while the agent waits.
- Claude asks whether to trust a new repository with answers that have no numbers. That question is only shown in the terminal.

## Not tested

macOS, two programs reading one `agy` conversation for hours, and Windows machines. `hc` is 0.1.22 and Apache-2.0, so pin the oldest version that works.
