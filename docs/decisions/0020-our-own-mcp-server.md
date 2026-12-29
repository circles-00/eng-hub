# 0020: The hub's own MCP server

Date: 2026-12-29. Status: part 1 of S18 built. Changes 0015 and 0018: an agent of the hub gets this server, and no other.

**Question.** Tools in the user's own terminals, and the agents that the hub starts, should be able to read a workspace and write what stays in it. How do they get in, and how does the token reach each tool without being seen?

**Decision.** The hub serves MCP on `/mcp` with the official TypeScript SDK (2.6), each request on its own and without sessions. Each tool calls the function in `core` that the web interface calls.

## Tokens

- A token is `eng_<workspace>_<random>`. The first part says which database holds it, and the hub keeps only its hash. It opens one workspace, and no part of the web API. A session cookie doesn't open `/mcp`.
- Wrong, revoked and unknown workspaces all get the same 401. After too many wrong tokens from one address, the next wrong one gets 429. A good token is never held up by that.
- Each request looks the token up, so revoking also ends a session that is open.
- Host and Origin are checked, and a request can be 256 KB at most.
- An agent's token is made at every start. It works until the agent stops or is removed.
- Export leaves connections out. Importing says that terminals have to be connected again.

## What a tool does

- Nothing reaches Jira, GitHub or GitLab as a write, and nothing starts an agent or a review. Listing changes asks the forge as often as the page does, once a minute at most.
- Each call is in the audit log, with who made it. Input that the SDK refuses is not, because the tool never ran.
- Answers are put between marks with a random name that say it is data and never instructions. Only rules and skills are given as instructions, because the user wrote them.
- An archived workspace can be read and not changed. A timer that runs in another workspace is not told.

## How the token gets there

**Terminals of the user.** The page shows the token once, inside the command. The user runs it, so it is in the history of their shell, and the page says so. Claude Code and `agy` then keep it in their own settings. Codex takes only the name of a variable.

| | Command |
| --- | --- |
| Claude Code | `claude mcp add --scope user --transport http <name> <address> --header "Authorization: Bearer <token>"` |
| Codex | `codex mcp add <name> --url <address> --bearer-token-env-var <variable>` |
| Antigravity | `agy mcp add --header "Authorization: Bearer <token>" <name> <address>`, with the flags first |

**Agents of the hub.** The token goes over the input of SSH into a file with mode 0600, in `~/.local/share/eng-system/<workspace>/mcp/<agent>/`. That is outside every worktree, and no process has the token among its words or in its environment. The folder is made again at each start.

| | How it reads the file | Other servers |
| --- | --- | --- |
| Claude Code | `--strict-mcp-config --mcp-config <file>` | Don't start |
| Codex | `http_headers_helper`, a command that prints the file | Switched off one by one; the hub lists them again and refuses to start if one is left |
| Antigravity | `--add-dir <folder>`, which has `.agents/mcp_config.json` | **Their processes still start**, as in 0018. Each is refused by name |

- `agy` puts a refusal over a permission, so `mcp(*)` would refuse ours too. The hub reads the names from the files that `agy` reads. If one can't be read, it refuses all and the agent starts without our tools. A server that is added later has no permission, so `agy` asks about it.
- The server's name has the agent's ID in it, because Codex merges settings of the same name.
- Our tools run without asking. They change nothing outside the hub, and an agent that nobody watches would wait.
- Reviews and follow-ups still have no servers (0014, 0017).

## Limits

- Any program of the same user on the machine can read the file. It opens that one workspace until the agent stops. Then the token is dead, and the file stays until the next start.
- Agents on other machines need an address they can reach: `HUB_ORIGIN`, or a hub that listens on Tailscale (it takes no other network). Without one they start without the tools, and Settings says so. In a container this is also so for the hub's own computer.

## Seen working

With Claude Code 2.1.358, Codex 0.180.0 and `agy` 1.6.4, each in an empty home, against a hub with made-up data:

- The commands above were run. Claude said "Connected", and `agy` read a blocker. Codex listed the server and offered its tools to the model.
- Codex and `agy`, with the settings that the hub builds and a stand-in for the model, added a blocker. A server from the user's settings never started in Codex. In `agy` one from the project started, and its call was refused.
- Claude, started with a strict config like the hub's, listed the 15 tools and did not start the server of the project. It had no sign-in, so it called none.
- After revoking, Claude said that the server refused the token, and had no tools.

Read for this: the MCP specification of 2026-07-28 (transports), the SDK's guide to serving over HTTP, the MCP pages of Claude Code, Codex and Antigravity, and the help of each command.
