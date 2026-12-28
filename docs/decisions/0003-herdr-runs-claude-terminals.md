# 3. Headless herdr runs the Claude terminals

**Question.** Can a live Claude Code session run in headless herdr and be used from a browser, locally and over SSH?

**Decision.** Yes, continue with herdr. The conditions under "Must do" are not optional: two of the defaults are unsafe for us.

Checked with herdr 0.9.5 and Claude Code 2.1.358 on one Linux laptop, on 2026-12-28. SSH was a private OpenSSH server on loopback, also with 25 ms added each way. The test harness was thrown away. Samples are in `packages/agent-runtime/src/fixtures/`: the frames are one real stream, with a separately observed `terminal.closed` added at the end; user, host and paths are replaced.

## Answers

| # | Question | Answer | How it was shown |
| --- | --- | --- | --- |
| 1 | Start, prompt, answer | Yes | `agent start` then `agent prompt --wait` returned a real answer. In a new folder, start fails with `agent_not_ready` at the trust question; `down`, `enter` accepts it (the default is "No, exit"). Subfolders and git worktrees of a trusted repository were not asked. |
| 2 | State | Partly | In 5 permission or question prompts, `blocked` came 0.05 to 0.3 s after Claude's own hook; `done` or `idle` about 0.2 s after `Stop`. It worked without herdr's hook, and at 48x14 and 30x8. Theme and login screens are wrongly reported as `idle`. |
| 3 | Live terminal | Yes | xterm.js 6 in Chromium: colours, box drawing, wide-character alignment, typing, resizing, scrolling. The machine has no Japanese font, so those glyphs were blank. |
| 4 | Reconnect | Yes | Dropped the browser socket, killed `ssh`, then killed the hub while 400 lines printed. The final screen equalled herdr's, and scrollback held each line once. |
| 5 | Events over a forwarded socket | Yes | Same events, within 1 ms of local. `events_lost` was forced by stalling a reader: herdr sends that error and closes the connection. |
| 6 | SSH and its delay | Yes | See the delay table. |
| 7 | Survival | Partly | Survives viewer, SSH and hub loss, and a server started over SSH outlives that connection. Killing the herdr server ends Claude; `claude --resume <id>` in a new pane kept the conversation. |
| 8 | Claude flags | Yes | The plugin skill and the appended prompt each returned their codeword; the transcript used the given session ID. The strict MCP flags were accepted, but the resulting server list was not inspected. |
| 9 | Approve with keys only | Yes | `1` approved Bash, Write and a question; `esc` refused. Also done from buttons on a phone-sized page. |

| Key press to frame | Median | 95% |
| --- | --- | --- |
| Local | 2 ms | 20 ms |
| CLI over SSH | 1 ms | 17 ms |
| Local CLI on forwarded sockets | 1 ms | 18 ms |
| CLI over SSH, 50 ms round trip | 51 ms | 70 ms |
| Forwarded sockets, 50 ms round trip | 51 ms | 69 ms |

SSH adds only the network round trip. **Use the CLI over SSH for terminals** and **a forwarded `herdr.sock` for commands and events**. Forwarding the terminal socket too would tie the hub to each machine's herdr version, because that protocol is private.

## Messages

```
herdr --session S server
herdr --session S workspace create --cwd DIR --env K=V --no-focus     -> .result.root_pane.pane_id
herdr --session S agent start NAME --kind claude --pane P -- --session-id UUID \
  --plugin-dir DIR --append-system-prompt TEXT --strict-mcp-config --mcp-config FILE
herdr --session S agent prompt NAME TEXT --wait --timeout MS
herdr --session S pane send-keys P 1
herdr --session S terminal session control P --takeover --cols N --rows N
```

`control` prints one JSON object per line and reads the same way:

| Direction | Message |
| --- | --- |
| out | `{"type":"terminal.frame","seq":1,"encoding":"ansi","width":60,"height":12,"full":true,"bytes":"<base64>"}` |
| out | `{"type":"terminal.closed","reason":"terminal attach taken over"}` |
| in | `{"type":"terminal.input","text":"..."}`, or `"bytes":"<base64>"` |
| in | `{"type":"terminal.resize","cols":80,"rows":24}` |
| in | `{"type":"terminal.scroll","direction":"up","lines":3}` |
| in | `{"type":"terminal.mouse","action":"down","button":"left","column":12,"row":5}` |
| in | `{"type":"terminal.release"}` |

Frames are repaints of a screen grid, not the program's raw output. `seq` starts at 1 for each stream, and the first frame is always full. Resizing, even to the same size, sends a full frame.

Events: send `{"id":"1","method":"events.subscribe","params":{"subscriptions":[{"type":"pane.agent_status_changed","pane_id":"w1:p1"}]}}`. Lifecycle events come back named with an underscore (`pane_updated`), status with a dot (`pane.agent_status_changed`).

## Must do

**T09 (agents and state)**

- Start the server with our own `HERDR_CONFIG_PATH` containing `[session] resume_agents_on_restore = false`. By default a restarted server runs plain `claude --resume <id>`, **dropping strict MCP, the plugin folder and the permission mode**. With the setting off, nothing was launched. Resume agents ourselves with the full flags.
- Before the first prompt, require `agent explain NAME --json` to have a `matched_rule`. On theme and login screens it is null with `fallback_reason: "default_known_agent_idle_fallback"`, while `agent start` reports success, so a prompt would be typed into a menu.
- Show the trust question to the user. Do not answer it silently.
- After answering an approval, wait for `state_change_seq` to grow. Status stays `blocked` for up to 0.3 s, so an immediate wait returns the old state.
- `done` means idle but not yet seen, by herdr's idea of focus. Treat `idle` and `done` as one state and keep "seen" in the hub.
- States come from matching the screen against rules herdr downloads, so a Claude update can break them. Show `unknown` honestly.
- Subscribe to status once per pane. On `events_lost` or a dropped socket, subscribe again, then read `session.snapshot`.
- Use the full path to `herdr`; `~/.local/bin` was not in the SSH command path.

**T22 (terminal)**

- Hold one `control` stream per open agent in the hub and share it between browsers. A second controller is refused, or with `--takeover` ends the first. The program has one size, so the active viewer chooses it and others scale. `observe` at a smaller size cuts off the bottom, where approvals appear.
- Avoid `observe` over SSH: after a dropped connection it stays on the machine until the next output.
- Give xterm.js no scrollback. Scrolling goes to herdr and moves every viewer. `pane read --source recent` returns at most 1000 lines.
- Always reconnect with `--takeover`; a frozen connection held the terminal until SSH noticed, 14 s with a 5 s keepalive and 2 tries.
- Send special keys with `pane send-keys`, which respects cursor-key mode, and wrap pasted text in bracketed-paste markers. Frames do not tell the browser about either mode.
- Bundle a monospace font.

## `AgentRuntime` port

- `openTerminal` yields `{ seq, full, cols, rows, bytes }` and accepts input, resize, scroll and close. Reconnecting means a new full frame; replaying missed chunks is unnecessary, so the hub only numbers its own shared stream. ARCHITECTURE.md should say this in place of "asks for what it missed".
- `start` can return `needs answer` (trust, login) as a normal result.
- `watch` gives current state first, then changes, and can say "state was lost, read again".
- Add `resume(sessionId)`.

## Not tested

- A real second laptop, Tailscale, a flaky mobile network, macOS, and whether a system login manager stops the server at logout.
- A signed-in separate `CLAUDE_CONFIG_DIR`. A new one asks for theme and login, which the user must do once for each. State without herdr's hook was shown by not loading user settings instead.
- Plan approval, multi-question dialogs, background agents, long sessions, a real phone, and the detection rules built into herdr without the downloaded ones.
- Moving to another herdr or Claude version. T09 should record both versions for each machine.
