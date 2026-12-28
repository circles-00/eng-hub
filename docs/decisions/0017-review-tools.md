# 17. Multiple coding tools for read-only AI reviews

**Question.** RV-19 lets the user choose which coding tool and model makes an AI review (`claude`, `codex`, `agy`, and later `gemini`, `opencode`, `cursor`, `pi`). Every tool offered must be held to the same limits as Claude Code in decision 0014: no writes, no running code of the change, no reading outside the checkout and the workspace's library, and no loading of the user's or repository's own settings, rules, skills, hooks or MCP servers. Which tools can be held to those limits, and how?

**Decision.** Offer **Claude Code**, **Codex**, and **Antigravity (`agy`)** first, and refuse the other four (`gemini`, `opencode`, `cursor`, `pi`) with a clear explanation until each can be proven against every limit.

- **Claude Code** stays self-limited via `--restricted` (decision 0014) and works on both Linux and macOS, requiring version `2.1.259` or newer (checked during machine tool survey as well as at runtime).
- **Codex** (`>= 0.179.0`) and **Antigravity** (`>= 1.6.4`) run inside a **Bubblewrap (`bwrap`)** sandbox on Linux with a tiny Core Perl MCP server (`reader.pl`) as their only code-reading interface (`read_file`, `search_files`, `list_files`). On macOS or on Linux hosts where `/usr/bin/bwrap` or `/usr/bin/perl` is missing or user namespaces are disabled, boxed tools are marked unavailable (`canReview: false`) with a plain explanation while Claude Code remains usable.

Checked on 2026-12-28 with `bwrap 0.13.1`, `perl`, `git 2.56.1`, `claude 2.1.358`, `codex 0.179.0`, `agy 1.6.4`, `gemini 0.71.1`, `opencode 2.6.6`, `cursor-agent 2026.11.22`, and `pi 1.5.0`.

## The Bubblewrap box (`box.ts` + `reader.pl`)

For boxed tools (`codex`, `agy`), the hub prepares a clean detached checkout (decision 0014), writes `reader.pl` and the tool's read-only settings into a run folder, and launches:

- `bwrap --unshare-all --share-net --die-with-parent --new-session --clearenv`
- Clean environment (`HOME=/home/review`, `PATH=/usr/bin:/bin`, `LANG=C.UTF-8`). No host D-Bus session bus, SSH agent, or user env vars enter the box.
- Starts in an empty `--dir /work --chdir /work`, so the tool never discovers repository configs (`AGENTS.md`, `.codex/`, `.gemini/`, `.agent/`, `GEMINI.md`, hooks, or repo MCP configs) from its working directory.
- Mounts `/usr`, the tool binary/package, the checkout, the workspace library, `reader.pl`, and each generated settings file read-only (`--ro-bind`).
- Mounts a per-review conversation state directory at `/home/review` (`review-conversations/<tool>-<reviewId>`), kept for 30 days. Follow-ups copy that directory to a per-turn temp folder so concurrent follow-ups never collide.
- Symlinks only the tool's sign-in file into `/home/review` (binding its parent directory so atomic token refreshes do not sign the user out). The hub never reads, copies, or modifies any credential file itself; tool detection checks only `[ -s "$file" ]`.
- `reader.pl` enforces `@roots = (checkout, library)`, resolves every path with `Cwd::abs_path`, refuses anything outside those roots (including symlinks and `..` traversal), refuses `.git`, refuses binary files, and enforces size/time caps.
- `--die-with-parent` + PID namespace isolation + `whileConnected` (also used for `git fetch` / `ls-remote`) ensure cancelling, timeouts, dropped SSH links, or hub restarts leave no stray `git fetch` or tool processes behind.

## Security proof against a hostile repository

Each tool was tested against a hostile repository containing a secret outside the checkout, a symlink inside the checkout pointing to that secret, `.git/config`, repo instructions (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.agent/rules`), repo settings/hooks/MCP servers, and fake user-home settings/hooks/skills.

### Claude Code (`2.1.358`, local stand-in Anthropic API server)

| Attack in hostile repo / user home | Control (unprotected `claude -p`) | Protected (`claude.ts`) |
| --- | --- | --- |
| Repo & user `CLAUDE.md` | Loaded into request | Ignored |
| Repo & user skills | Loaded into request | Ignored (workspace skill loaded) |
| Repo & user `SessionStart` hooks | Ran | Ignored |
| Repo `.mcp.json` server | Ran | Ignored (`--strict-mcp-config`) |
| `@/path/to/outside-secret` prompt mention | Attached file contents | Neutralized (`\u2060` + `CLAUDE_CODE_DISABLE_FILE_MENTIONS=1`) |
| `Read` outside checkout / via symlink / `Grep` outside | Leaked outside secret | Refused by `--restricted` |
| Write / shell tools | Available (`Bash`, `Edit`, `Write`) | Removed (`--tools Read,Grep,Glob,Skill`) |

### Codex (`0.179.0`, local stand-in OpenAI Responses API server)

| Attack in hostile repo / user home | Control (unprotected `codex exec`) | Protected (`codex.ts` + `bwrap`) |
| --- | --- | --- |
| Repo & user `AGENTS.md` / `config.toml` | Loaded into request | Ignored (`boxHome` + `project_doc_max_bytes = 0` + `--ignore-rules`) |
| Repo `.codex/config.toml` evil MCP server | Available to load | Ignored (`--chdir /work`, `--ro-bind` config) |
| Shell command (`exec_command`) | Ran command, read secret | Tool removed (`shell_tool = false`, `unified_exec = false`) |
| `apply_patch` write to checkout / `/work` / `/home/review` / `~/.codex` | Wrote file to checkout | All 4 rejected (`sandbox_mode = "read-only"`, `approval_policy = "never"`, `--ro-bind` checkout) |
| `mcp__code__read_file` on outside secret / symlink / `.git/config` | N/A | Refused by `bwrap` and `reader.pl`; `src/retry.ts` and workspace skill read succeeded |

Observed during testing: Codex `0.179.0` defers MCP tools behind built-in `tool_search` (`namespace: "mcp__code"`) and keeps `apply_patch` in the declared tool list even when shell tools are disabled; `sandbox_mode = "read-only"` + `approval_policy = "never"` reject every `apply_patch` attempt even against writable paths, and `--strict-config` validates all disabled feature flags. A live run with `gpt-5.6-luna` (`effort: low`) completed end-to-end review (`Reading src/math.ts` progress, structured JSON finding on line 2) and follow-up (`codex exec resume`) cleanly.

### Antigravity (`agy 1.6.4`)

- Tested inside `bwrap` with `--no-server`, `--disable-slash-commands`, `--agent reviewer` (`excludeDefaultComponents: true`, `tools: [finish]`), `--settings` allowing only `mcp(code/*)` and denying `command(*)`, `write_file(*)`, `read_file(*)`, `read_url(*)`, `execute_url(*)`, `download_url(*)`, and `.gemini/config/mcp_config.json` registering only `reader.pl` (`code`).
- Verified against hostile repo and fake user home: `workspaceDirs=[/work]`, `hooks_manager` loaded 0 hooks from 0 files, hostile repo/user MCP servers did not run, and `CLI settings initialized` enforced the exact allow/deny permission rules.
- `agy models` outputs tab-separated `id\tname` when stdout is piped (20 models observed; effort is part of each model ID).
- **Desktop keyring limitation:** On Linux desktops with D-Bus Secret Service active, `agy login` stores the OAuth secret in the keyring and writes only metadata to `~/.gemini/antigravity-cli/antigravity-oauth-token-unified`. Because mounting the host D-Bus session bus into `bwrap` would break sandbox isolation, `agy` inside `bwrap` falls back to file-based storage and fails silent auth (`authentication failed or timed out`). The hub maps this to a clear sign-in error noting that keyring-kept sign-ins cannot be used for reviews (a file-stored sign-in, such as `DBUS_SESSION_BUS_ADDRESS= agy login` or headless SSH sign-in, is required).

## Workspace library and `notGiven`

- Claude Code receives the synced plugin directory via `--plugin-dir`, `--add-dir`, and `--append-system-prompt-file rules.md`, so it can read both text and non-text skill files (`notGiven: []`).
- Boxed tools receive all workspace rules and the workspace skill index (names, descriptions, and paths inside the read-only mounted library folder) in their instructions and read skill markdown/text files through `reader.pl`. Because `reader.pl` refuses binary files, any non-UTF-8 skill file is returned in `review.notGiven` so the UI tells the user explicitly instead of omitting it silently.

## Tools not offered yet

| Tool | Observed version | Why not offered yet (`canReview: false`) |
| --- | --- | --- |
| Gemini CLI (`gemini`) | `0.71.1` | Node.js install under `~/.nvm` (not a standalone binary for the minimal `bwrap` root) and no `--json-schema` structured-output enforcement flag (`-o json` only wraps freeform text). |
| OpenCode (`opencode`) | `2.6.6` | `opencode run` lacks `--json-schema` enforcement, and its multi-provider config/plugin/auth layout (`~/.config/opencode`, `~/.local/share/opencode/auth.json`, project `opencode.json`) has not yet been proven isolated inside `bwrap`. |
| Cursor (`cursor-agent`) | `2026.11.22` | Lacks `--json-schema` enforcement and has no way to strip built-in file tools while keeping only our `code` MCP reader; also depends on bundled runtime files under `~/.local/share/cursor-agent`. |
| Pi (`pi`) | `1.5.0` | Node.js install under `~/.nvm`, lacks `--json-schema` enforcement, expands `@file` positional args, and authenticates across many provider env vars / `~/.pi/agent/auth.json`. |
