# Architecture

## Shape

```
Phone / desktop browser
        │ HTTPS + WebSocket, tailnet only
        ▼
Hub: Bun server + built web app + SQLite files
        │ OpenSSH over Tailscale, or over the local network
        ├──► Laptop A: herdr-core, Claude Code, Codex, Antigravity, git
        ├──► Laptop B: same
        └──► any added machine
```

We install no daemon of our own on machines. The hub drives `git`, `herdr-core` and the tools (`claude`, `codex`, `agy`) over SSH.

## Decisions

| Area | Choice |
| --- | --- |
| Language | TypeScript, strict, ESM, everywhere |
| Monorepo | Bun workspaces |
| Web | Vite, React, TanStack Router, Query and Virtual, Radix primitives, CSS Modules with design tokens |
| Server | Bun, Hono, client typed by route contracts in `contracts` (decision 0001) |
| Validation | Zod at every edge: HTTP, socket, process output, forge and Jira responses |
| Data | SQLite through Drizzle, one hub file and one file per workspace |
| Terminal | xterm.js |
| Highlighting | Shiki, in a web worker |
| Checks | Biome, `tsc`, `bun test`, Playwright with the system Chromium, dependency-cruiser |

Use current stable versions and read their current docs before using an API. Changing a row needs a short record in `docs/decisions/`.

## Packages

```
apps/
  hub/            HTTP and socket routes, wiring, jobs. No business rules.
  web/            Screens and data fetching, organised by feature.
packages/
  contracts/      Zod schemas and types shared by hub and web. No logic.
  core/           Domain rules, use cases, and the ports below. No I/O.
  db/             Drizzle schemas, migrations, repositories.
  machines/       Finding devices on Tailscale and the local network, SSH and local execution, readiness.
  agent-runtime/  AgentRuntime implemented with herdr-core, and a reader for each tool's conversations.
  claude/         Headless Claude runs for reviews and follow-ups.
  forge/          GitHub and GitLab behind one interface.
  jira/           Jira Cloud.
  calendar/       Reading calendar feeds from the internet, and from nowhere else.
  diff/           Diff parsing, word changes, line anchoring. Pure, runs in browser too.
  ui/             Design tokens and components. Knows nothing about the domain.
  testing/        Fakes for every port, plus fixtures.
```

### Dependency rules (enforced in CI by dependency-cruiser)

- `contracts` and `diff` import no other package of ours.
- `core` imports only `contracts` and `diff`.
- Adapters (`db`, `machines`, `agent-runtime`, `claude`, `forge`, `jira`, `calendar`) import `core` and `contracts`, never each other. If one needs another's ability, it takes a port as an argument.
- Only `apps/hub` knows which adapter is behind a port.
- `apps/web` imports `contracts`, `diff` and `ui` only.
- No cycles. No deep imports; each package exports through its `index.ts`.

### Ports in `core`

`MachineDirectory` (discover), `MachineExecutor` (run, stream), `Branches` (find, open, read a merge), `AgentRuntime` (start, stop, prompt, steer, interrupt, attach a file, read and answer a question, read and change settings, list commands, watch, follow a conversation, open terminal), `ReviewEngine` (review, follow up, cancel), `Forge` (list, read, submit review), `IssueTracker`, `CalendarFeeds`, `SecretStore`, `Notifier`, `Clock`, and repositories.

Each port has one contract test suite, run against both its fake and its real adapter. A fake that drifts from reality therefore fails.

## Data and isolation

```
data/
  hub.sqlite                      login, sessions, workspace list, shared library items
  workspaces/<id>/workspace.sqlite  projects, machines, workspace and project library items, reviews, audit
  backups/
```

(Machines and libraries are kept in SQLite databases rather than folders under `data/`; see `docs/decisions/0011-machines-and-libraries-in-databases.md`.)

- Workspace routes live under `/api/w/:workspaceId`. Middleware opens that workspace's context, holding its repositories, secrets and machine links. Handlers receive only this context, so there is no global database to misuse.
- Secrets are encrypted with a key read from a separate file with mode 0600, outside `data/` and not included in backups. The restore guide says so.
- The running timer is a pointer in `hub.sqlite` holding only a workspace and entry ID.
- A time entry holds either a start and end in UTC, or a calendar day and an amount when no start was given. Decision 0016 explains this, and the order of tickets.
- This isolation prevents mixing. It does not stop a process on a machine from reading other files of the same Linux user. The docs must state this honestly. Separate machines per workspace give the stronger boundary.

## Machines

- **Discovery:** `tailscale status --json`, parsed with Zod, and the local network. In Docker the host's Tailscale socket is mounted.
- **Local network:** devices with SSH on the private networks of real network cards, never those of containers or tunnels. It is searched only when the user asks or while the add page is open: one search at a time with 10 s between them, one connection to the SSH port of each address, in the hub's own /24 and the neighbour table. Avahi tells the names. `HUB_LOCAL_NETWORK` sets other networks or turns it off. Typed addresses must be private or on Tailscale, and `ssh` only ever gets the address that a name led to.
- **Identity:** a machine is its pinned host key. The name says where to look first. The same key on both networks is one device, in lists, between workspaces and when the hub decides whether two workspaces share a Claude sign-in. That is decided when a machine is added and again when a new key is confirmed.
- **Way:** `locator.ts` picks Tailscale when the device shows its pinned key there, and otherwise an address on the local network that shows the pinned key. It looks again after 10 s or a lost connection. While a machine is offline it only tries its own names and last address; Check again and the add page search the network, and so find one that got a new address and has no name. Last addresses are hints, kept in `machines/places.json` in the data folder, and can be deleted.
- **Connection:** system OpenSSH with connection sharing, a dedicated hub key, strict host key checking and pinned keys in the hub's own known-hosts file. In Docker the hub's own laptop is reached over SSH like any other; running natively it may use local execution.
- **Running commands:** the executor takes a program and an argument array and does the shell quoting in one tested place. No other code builds shell strings.
- **Per workspace on a machine:** herdr-core session `eng-<workspace>`, own folder under `~/.local/share/eng-system/<workspace>/`, and own `CLAUDE_CONFIG_DIR` when the machine serves more than one workspace.
- **Rules and skills:** synced there as a plugin folder and passed with `--plugin-dir` and an appended system prompt. Each project has a folder of its own, `library-<project>`, so sending one never changes what an agent of another reads (decision 0019). `itemsInUse` in `core/src/library/items.ts` decides what a project gets, and nothing else does. `~/.claude` is not touched.

## Agents

Each agent is the tool's own terminal program, kept by `herdr-core` on its machine. The hub is never its parent, so agents outlive the page and the hub. Decision 0018 says why, and lists what the adapter must do. Read it before touching `agent-runtime`.

The conversation is read from beside the session: Claude's file, `codex app-server` or `agy acp`. One reader per tool turns it into `ConversationItem`s, and nothing after that knows which tool it was. What differs between tools (names, modes, commands) is data in `agentTools` in `contracts`. When a conversation can't be read, the page says so and offers the terminal.

What a session shows over its conversation, a question or what a command opened, becomes one `AgentQuestion` with buttons. All that presses keys goes through the guard in `agent-runtime`, so a press only meets the screen that it was meant for. Messages that wait are records of the workspace, sent by one lane for each agent in `core`.

Files attached to a message are in a folder of the agent on its machine, below that of its workspace. They stay when it stops and go when it is removed. A page gets a picture by the name of its file, never by a path. The hub reads it only from that folder, follows no link, and answers only with PNG, JPEG, GIF or WebP by what the file contains.

Sessions started without the hub run in the default session. They are listed by machine and matched to a project by folder, longest checkout first. One that belongs to another workspace is never listed or named. Nothing about them is stored, and the hub never offers to remove their folder.

Terminal data goes herdr-core → SSH → hub → socket → xterm.js. The hub holds one stream per open agent and shares it between browsers; the active viewer sets the size and others scale. Reconnecting gives a new full screen, so missed chunks are never replayed. Spaces, tabs and splits are kept with the terminals on the machine, and sessions started elsewhere are only watched (decision 0022). Slow clients are slowed or resynced, never allowed to grow memory without limit.

`createNotificationDispatcher` alone decides what the user is told. It goes to push and, over `/api/notices`, to the open pages of all workspaces (decision 0022).

Only `agent-runtime` knows herdr exists. The word does not appear in `core`, `contracts` or `web`.

## Tools of the hub

`/mcp` serves the hub's own tools to terminals that the user connected and to agents of the hub (decision 0020). A token opens one workspace. Each tool in `hub/src/mcp/tools.ts` calls a function of `core`, and `defineTool` marks the answer as data and writes the audit entry. A new tool goes there, and `isolation.test.ts` then asks for its input.

- Nothing here writes to a forge or to Jira, or starts an agent or a review.
- A tool that waits for the user waits for a record, never for something in memory, so a restart or a lost connection loses nothing (decision 0021). Whatever ends a connection or an agent calls `endOrphans`, which also ends the calls that wait.
- A tool can mark a finding as fixed. Only the user closes, posts or answers one.
- An agent with Claude Code or Codex gets this server and no other (`getsHubTools` in `agentTools`). One with Antigravity gets none, because it can't be kept from other servers. Reviews get none.

## Reviews

1. Fetch the head commit, and check it out in a repository of its own without any git settings, in the workspace's folder on the machine (decision 0014).
2. Run `claude -p` with JSON schema output, streaming progress, `--restricted`, tools that only read (`Read`, `Grep`, `Glob`, `Skill`) and strict MCP config (decision 0014). The diff, ticket and existing comments are passed as marked untrusted data.
3. Validate the result, anchor findings with `diff`, and save them.
4. Follow-ups resume that Claude session as a fork, still read-only.
5. A review never writes. "Fix this" and "Fix conflicts" do, by starting a normal agent through `AgentRuntime`: the first in a new worktree on a branch of its own, the second on the branch of the change.

Reviews are jobs saved in the workspace database. After a hub restart, a job is picked up again or clearly marked interrupted.

### Fixing conflicts

- `Branches` in `core` finds the branch of a change on a machine, opens it, and reads how far its merge is. It uses the folder that has the branch, or makes a worktree on it. It only ever moves a branch forward to its remote. Work that is uncommitted, unpushed, diverged or half merged, another agent in that folder, or an ignored file that the merge would replace, stops it before anything changes. It looks when the dialog opens, and again when the agent starts. When an agent goes on later, the folder must still have the branch and nobody else in it.
- A folder that lost its `.git` file makes git work on the repository around it. So `Branches` and the removal of worktrees first require that the folder is the top of its own worktree (`ownWorktree` in `machines/src/git.ts`).
- There is one such agent at a time for a change. The check and saving the agent are one synchronous step.
- A worktree made for it is marked `keepsBranch`: removing the agent removes that folder and never the branch. A folder that was there before is not recorded as the agent's, so it can't be removed.
- The page of the change shows the summary from the agent's own last message, and beside it what Git says about the merge. The two are never mixed.
- Its changes start with the files that had conflicts, and fold away what Git merged by itself. Nobody records which is which: `Branches.readConflicts` has Git do the merge again without touching a file, and compares. What differs from that merge was done by somebody and has a group of its own. When Git can't tell, there is one list with the reason.
- It is told not to push. `AgentRuntime` also passes what each tool documents for refusing the usual push commands, `gh` and `glab` (`agent-runtime/src/local-only.ts`). This stops habits, not intent: a script can still push. Codex has no such setting, and asks first in the modes it is offered in.
- Its rules, like those of a review, are built in (`core/src/library/default-rules.ts`) until the project or its workspace has a rule of the same name, `conflicts` or `review`.

## Security rules

- The hub can run commands on every machine, so a hub break-in is a break-in everywhere. Treat each route that way.
- Cookies are HttpOnly, Secure and SameSite=Strict. State-changing requests and socket upgrades check Origin.
- Code, tickets, comments, terminal output and AI output are untrusted. Render Markdown sanitised, never use raw HTML, and keep a strict CSP.
- Secrets never appear in logs, errors, process arguments, prompts or the audit log.
- Outside writes (forge, Jira) happen only from an explicit user action. Reviews carry an idempotency record. The only write to Jira is changing a ticket's status; tracked time never leaves the hub.

## Code standards

- Name things after the words in `SPEC.md`. One idea per file; split when a file has two reasons to change.
- Expected failures are typed results. Exceptions are for bugs. Never swallow an error.
- No `any`, no non-null `!`, no unchecked casts outside a parsing edge.
- Abstract at the ports above and where code truly repeats. No base classes, managers or helpers with a single caller.
- Comments explain why, not what. No commented-out code or TODOs; unfinished work goes in `PROGRESS.md`.
- Tests describe behaviour through public interfaces. Every fixed bug gets a test that failed first.

`bun run check` runs formatting, lint, types, dependency rules, unit and contract tests. `bun run e2e` runs all of Playwright. The first and the affected browser tests must pass before merging (`docs/BUILD.md`).
