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
- `--restricted` needs 2.1.248 and `--permission-prompts` 2.1.259. Older versions refuse to start, and the hub says to update.
- Claude runs only while the hub's end of its input is open. Cancelling, a crash of the hub and a lost connection all end it without the hub having to reach the machine.
- A review ends after an hour and a follow-up after 15 minutes, so that a Claude that hangs doesn't keep others waiting.
- What stays behind on a machine that went offline is removed when the next review starts there.

## Git

Git runs programs that its settings name. Many teams keep those programs in the repository (`filter.fmt.smudge=./scripts/fmt.sh`, `core.hooksPath=.husky`), so in a checkout of a change they are the change's own code. Settings such as `hook.<name>.command` were added only recently, so a list of what to switch off would always be behind.

The checkout is therefore not a worktree of the user's repository. It is a new repository without settings that borrows the objects of the user's (`objects/info/alternates`). Its git starts with an empty environment, without `HOME` and with `GIT_CONFIG_NOSYSTEM`, so it knows no filter, hook, `core.fsmonitor`, diff program, textconv, pager, alias or include, whatever `.gitattributes` asks for. Files of Git LFS stay pointers, and submodules stay empty. Removing it is `rm`. Checked with git 2.56.1.

- **Fetching** needs the user's sign-in, so it does read their settings. It runs in a folder that holds none of the change's files, where a program named relative to the repository does not exist, with hooks, maintenance, pruning, tags and submodules off. Only objects are added: no branch, tag or `FETCH_HEAD` changes. Even so, git runs `reference-transaction` hooks, which `core.hooksPath` alone does not stop when they come from `hook.<name>.command`.
- **Partial clones** lack files until something needs them. When the checkout finds some missing, they are fetched by name in the same way.
- **Claude Code runs git itself** in the checkout. It finds this repository, and gets no settings of the user or the environment.
- Not covered: programs that the user's settings name by a full path run while fetching, as they do for the user. A login program or a remote named relative to the repository doesn't work, and the review says that it could not fetch.
- This needs git 2.31.

## File mentions

Claude Code attaches a file when the prompt has `@path` or `@"path"` at the start, after white space or after a sign outside ASCII, so also when a diff or comment says so. That text then stands outside the marked blocks. `CLAUDE_CODE_DISABLE_ATTACHMENTS` stops it and also takes the list of skills away. `CLAUDE_CODE_DISABLE_FILE_MENTIONS` (2.1.299) replaces the file with a note, outside the blocks, that tells Claude to read it. So an invisible word joiner goes in front of each such `@`, and is taken out of everything Claude answers. The second setting stays on, in case a later version looks for mentions in another way. Checked with 2.1.358 against a local server in place of the Claude API.
