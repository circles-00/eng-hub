# 0015: How agents run and show

Date: 2026-12-28. Status: accepted by the S5 builder, to be confirmed.

Builds on 0003. All of it was run with the real runner over real SSH servers, and the parts about Claude also with Claude Code 2.1.358.

## Running

- **State is asked for every second.** 0003 suggests subscriptions. One question a second also shows that the machine is there, and can't miss an event. When a machine goes to sleep, its connection can end like a runner without agents, so the hub first checks that the connection still stands. Otherwise every agent would show as stopped.
- **An agent counts as started once its state is known.** For its first seconds the runner can't tell what Claude does.
- **A stopped agent goes on with `--resume`**, if the machine still has the conversation. Otherwise it starts with its first prompt.
- **Strict MCP isolation applies on every start and resume.** Since 0020 an agent gets the hub's own server and no other; what follows is for one without it. Each workspace's folder on the machine holds `~/.local/share/eng-system/<workspace>/empty-mcp.json` (`{"mcpServers":{}}`), passed with `--strict-mcp-config --mcp-config <file>` so agents (including in `auto` mode) cannot invoke external GitHub, GitLab or Jira MCP servers without hub confirmation (SY-10, 0003). `~/.claude` is never modified.
- **Workspace rules and skills are passed with `--plugin-dir`**, plus `--append-system-prompt-file <library>/rules.md`. A rule that allows only reading in that folder lets Claude open the extra files of a skill without asking, also in `plan` mode (seen with 2.1.358). `--add-dir` is not used: in a terminal Claude then asks whether to trust the folder before it starts, and the answer chosen at first is no. Reviews (0014) have no terminal, and keep it. Only `bypassPermissions` is switched off, for every agent. The user chooses between planning, asking first (the default), accepting edits, and auto.
- **Worktrees** are `~/.local/share/eng-system/<workspace>/worktrees/<name>-<id>` on a branch `agent/<name>-<id>`. An agent for findings always gets one, from the head commit of the reviewed change. The hub removes only folders and branches that it recorded as made by itself, and only if what would be lost is still what the user saw.

## The terminal

- All pages share one terminal per agent. Whoever last typed or changed the size of the window decides its size, and the others scale.
- The screen that the runner sends is always whole after connecting or resizing. Older output stays on the machine, and scrolling asks for it, so xterm.js keeps none.
- Sequences for titles, links, the clipboard and images are removed in the hub.
- xterm.js writes `<style>` elements and `style` attributes, which the content policy refuses. `terminal-document.ts` gives it a document that puts the same rules in constructed style sheets. The policy stays as it is.
- It is dark in both themes, because Claude's colours are made for that.
- Tab and Escape belong to the terminal, so F6 leaves it.
- Cursor keys (`Left`, `Up`, `Down`, `Right`, from either the keyboard or the phone key bar) go through `pane.send_keys` so the runner applies the pane's current cursor-key mode (DECCKM), which frames do not report. Single-byte keys (`Esc`, `Tab`, `Ctrl-C`, `Enter`) stay on `terminal.input` in the same stream as typed text so they cannot overtake preceding characters across two channels.
- A hidden page closes its socket, and gets a whole screen when it is seen again.

## Questions

Numbered answers on the screen become buttons, and the button presses that number. Each question has an ID made of its text and turn, so an answer never reaches the next question. Anything the hub can't read is answered in the terminal.

## Changes

The diff compares the commit where the agent started with all its files, committed or not, through a temporary index, so the user's own index is never touched. The hub keeps the last 8 versions in memory while someone reads them. Comments stay in the browser until they are sent as one prompt.

For an agent that fixes conflicts, `git merge-tree --write-tree` merges the newest commit of the target that the branch has into where the agent started. What differs from that is somebody's own work, however it got there, since an agent can also merge a branch that it made. The merges in between are only done again to find their conflicts. That needs Git 2.38 on the machine. The user's own programs for merging a file (`merge.*.driver`) are not run for this, so a file that has one counts as a file with conflicts.

## Attached files

The runner has a call that puts a file on the machine. It deletes the file when the terminal ends, which the hub causes with each stop, continue and new mode, and it can't be asked where its folder is. So the hub writes the file itself, to `~/.local/share/eng-system/<workspace>/attachments/<agent>`. Where `~/.local` or `~/.local/share` is a link, files can be attached and read there, but the hub removes none. Nothing tells when a session that was started elsewhere is over, so folders of those go when something is attached in that workspace and they had nothing new for 30 days.
