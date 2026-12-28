# 14. How an AI review is kept read-only

**Question.** A review reads code that a stranger may have written. What stops that code from doing something on the machine?

**Decision.** `claude -p` runs with `--restricted`, only the tools `Read`, `Grep`, `Glob` and `Skill`, `--permission-mode dontAsk`, and strict MCP config without servers. Nothing less is enough. Checked with Claude Code 2.1.358 on 2026-12-28, against a local server in place of the Claude API that asked for forbidden things.

| Tried by the change | Without `--restricted` | With it |
| --- | --- | --- |
| A hook in its `.claude/settings.json` | Ran | Ignored |
| Reading or searching a file outside the checkout | Allowed | Refused |
| Reading such a file through a link in the checkout | Allowed | Refused |
| Its own skills | Loaded | Not loaded |
| The user's own hooks and skills | Loaded | Not loaded |

- The workspace's library is given with `--plugin-dir`, `--add-dir` (skills have files of their own) and `--append-system-prompt-file` for its rules.
- `git worktree add` runs without hooks, because tools like husky keep them in the repository.
- `--restricted` needs 2.1.248 and `--permission-prompts` 2.1.259. Older versions refuse to start, and the hub says to update.
- Claude runs only while the hub's end of its input is open. Cancelling, a crash of the hub and a lost connection all end it without the hub having to reach the machine.
- What stays behind on a machine that went offline is removed when the next review starts there.
