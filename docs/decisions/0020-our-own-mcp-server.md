# 0020: The hub's own MCP server

Date: 2026-12-29. Status: part 1 of S18 built. Changes 0015 and 0018: an agent of the hub with Claude Code or Codex gets this server, and no other. One with Antigravity gets none.

**Question.** Tools in the user's own terminals, and the agents that the hub starts, should be able to read a workspace and write what stays in it. How do they get in, and how does the token reach each tool without being seen?

**Decision.** The hub serves MCP on `/mcp` with the official TypeScript SDK (2.6), each request on its own and without sessions. Each tool calls the function in `core` that the web interface calls.

## Tokens

- A token is `eng_<workspace>_<random>`. The first part says which database holds it, and the hub keeps only its hash. It opens one workspace, and no part of the web API. A session cookie doesn't open `/mcp`.
- Wrong, revoked and unknown workspaces all get the same 401. Wrong tokens are counted for the whole hub, not for each address, because behind Tailscale's proxy all requests come from the same one. After five, wrong ones get 429 for 30 seconds, and each one after a wait doubles the next, up to 15 minutes. The count starts again with the hub. A good token is never held up by it. The log has a line for each one that was counted, and none for those that got 429.
- Each request looks the token up, so revoking also ends a session that is open. An archived workspace still allows it, because it only takes access away.
- Host and Origin are checked, and a request can be 256 KB at most.
- An agent's token is made at every start. It works until the agent stops or is removed.
- Export leaves connections out. Importing says that terminals have to be connected again.

## What a tool does

- Nothing reaches Jira, GitHub or GitLab as a write, and nothing starts an agent or a review. Listing changes asks the forge as often as the page does, once a minute at most.
- Each call is in the audit log, with who made it. Input that the SDK refuses is not, because the tool never ran.
- Answers are put between marks with a random name that say it is data and never instructions. Only rules and skills are given as instructions, because the user wrote them.
- An archived workspace can be read and not changed. Reading never tells about a timer of another workspace. Starting one says that a timer elsewhere stopped, without saying where or on what.

## How the token gets there

**Terminals of the user.** The page shows the token once, inside the command. The user runs it, so it is in the history of their shell, and the page says so. Claude Code and `agy` then keep it in their own settings. Codex takes only the name of a variable.

| | Command |
| --- | --- |
| Claude Code | `claude mcp add --scope user --transport http <name> <address> --header "Authorization: Bearer <token>"` |
| Codex | `codex mcp add <name> --url <address> --bearer-token-env-var <variable>` |
| Antigravity | `agy mcp add --header "Authorization: Bearer <token>" <name> <address>`, with the flags first |

**Agents of the hub, with Claude Code or Codex.** The token goes over the input of SSH into a file with mode 0600, in `~/.local/share/eng-system/<workspace>/mcp/<agent>/`. That is outside every worktree, and no process has the token among its words or in its environment. The folder is made again at each start.

| | How it reads the file | Other servers |
| --- | --- | --- |
| Claude Code | `--strict-mcp-config --mcp-config <file>` | Don't start |
| Codex | `http_headers_helper`, a command that prints the file | Switched off one by one; the hub lists them again and refuses to start if one is left |

- **Antigravity gets no tools and no token**, and every MCP call is refused with `mcp(*)`. Its processes of other servers still start, as in 0018. `agy` 1.6.4 has no switch that loads one server only, and a refusal goes over a permission, so `mcp(*)` would refuse ours too. Refusing the others by name was built and dropped: `agy` finds servers in more folders and spellings than the hub can list, and one that was missed ran after one press. The user can still connect `agy` in a terminal of their own.
- The server's name has the agent's ID in it, because Codex merges settings of the same name.
- Our tools run without asking. They change nothing outside the hub, and an agent that nobody watches would wait.
- Reviews and follow-ups still have no servers (0014, 0017).

## Limits

- Any program of the same user on the machine can read the file. It opens that one workspace until the agent stops. Then the token is dead, and the file stays until the next start.
- In development, `bun dev` keeps the hub on port 24400 (`HUB_PORT` changes it), because the address is in the settings of connected terminals. If the port is taken it stops and says so.
- Agents on other machines need an address they can reach: `HUB_ORIGIN`, or a hub that listens on Tailscale (it takes no other network). Without one they start without the tools, and Settings says so. In a container this is also so for the hub's own computer.

## Seen working

With Claude Code 2.1.358, Codex 0.180.0 and `agy` 1.6.4, each in an empty home, against a hub with made-up data:

- The commands above were run. Claude said "Connected", and `agy` read a blocker. Codex listed the server and offered its tools to the model.
- Codex, with the settings that the hub builds and a stand-in for the model, added a blocker. A server from the user's settings never started.
- Claude, started with a strict config like the hub's, listed the 15 tools and did not start the server of the project. It had no sign-in, so it called none.
- After revoking, Claude said that the server refused the token, and had no tools.

Read for this: the MCP specification of 2026-07-28 (transports), the SDK's guide to serving over HTTP, the MCP pages of Claude Code, Codex and Antigravity, and the help of each command.
