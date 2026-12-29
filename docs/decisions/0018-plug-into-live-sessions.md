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
- **No MCP servers but the hub's own** (0020)**:** Claude has a strict config with only that. Codex gets every other configured server switched off for the run, and `apps` and `plugins` disabled; the adapter checks the result and refuses to start otherwise. `agy` has no such switch: a deny rule refuses every call, the hub's own tools too, but the server processes still start.
- **Rules and skills:** a plugin folder for Claude, `developer_instructions` for Codex, and an added folder with `AGENTS.md` for `agy`.
- Another mode or model for an agent of the hub means ending the tool and resuming its conversation. The hub offers it only while the agent waits. Sessions from elsewhere: see S15.

## Seen while building S15

**Lists and other screens.** What a command opens leaves the status at `idle`, so the page reads the screen. Each tool ends such a screen with a line that names its keys, and that line is how one is known. The options, what counts now and the keys come from there. An answer moves the pointer, reads the screen again, and only then takes the option. A choice that would let the tool do everything unasked is named and never offered.

| | Claude | Codex | `agy` |
| --- | --- | --- | --- |
| Another mode | `shift+tab`, read back from the screen | `/permissions`, opened again to read it back | `shift+tab`, read back |
| Another model | `/model`, taken with `s`: this session only | `/model`, then the effort, taken with `s`: this session only | `/model`: **also the default for new sessions**, and the page says so |
| Send now | `ctrl+enter`: stops the answer. A shell command goes on in the background | Enter: reaches it as it works | `alt+m`: reaches it as it works |
| Own commands | files of commands and skills | `skills/list` of `app-server`, called with `$` | `agy acp`, `available_commands_update` |

- Typing `/model <name>` in Claude, or Enter in its list, saves the default. The page never presses Enter there.
- After `s`, Claude may ask "Switch model?" because the conversation is cached. Yes keeps it to this session. Seen with an empty file in the place of the user's settings: it stayed empty, and got the model after Enter in the list.
- `terminal.send` takes about 5 s to answer for a command that starts no turn, so the page looks for a list before the answer is there. Another mode in Codex opens its list twice and takes about 11 s.
- `-a on-request` alone lets Codex's own reviewer approve. Asking the user needs `-c approvals_reviewer="user"` too.
- **An unfinished command is completed by the tool.** `/exi` with Enter ended Claude, also with a space behind it. Codex completes it only without the space, and otherwise leaves it in its box. `agy` does not complete it, but left it in its box too. So the hub sends only a command that it knows exactly: those listed in `packages/contracts/src/agents.ts` and what the machine tells. An exact one was the first choice in every list that was tried. With words behind it, or as a path such as `/tmp/a`, nothing is completed. A new command of a tool has to be added to that list.
- **Text in the box joins the next prompt**, so a prompt is held while somebody's text is there. What the tools suggest in an empty box is drawn faint, which only `terminal.attach` shows. With `observe` it leaves the size as it is.
- **Claude with bypass available** goes from planning to that mode with the next `shift+tab`, and to auto only after it. The hub finds out from the words it was started with and the settings files, and then does not leave planning that way. The question about a plan offers the mode as the first answer, which is named and has no key.
- **Messages that wait are kept by the hub**, not in the tools' own queues, because those can't be taken back one by one. Each is marked before it is sent. After a restart in that moment nobody knows whether it arrived, so it is held for the user to decide.
- What a shell command changed is in Claude's file as `bashEditDiff`, but only where Claude has that switched on. It was missing in a plain session and there with `CLAUDE_CODE_BASH_EDIT_DIFF=1`, which is not documented. It covers whatever changed while the command ran. Its `screened` was true although Claude's own terminal showed the lines, so the page shows them too. Codex and `agy` keep nothing of the kind, so there the command is shown.

## Not tested

macOS, two programs reading one `agy` conversation for hours, and Windows machines. `hc` is 0.1.22 and Apache-2.0, so pin the oldest version that works.
