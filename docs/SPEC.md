# Spec

What the system must do. How it is built is in `ARCHITECTURE.md`, how it looks and behaves is in `DESIGN.md`, how agents build it is in `BUILD.md`.

Only the user changes this file. An agent that finds a criterion wrong or impossible records it under "Needs the user" in `PROGRESS.md` and works on something else.

## Product

A private web dashboard for one engineer who works in several separate contexts, such as a job and side projects. From a phone or a desktop they can see their day, review code with AI and by hand, and run Claude agents on any of their machines.

### Words

| Word | Meaning |
| --- | --- |
| Hub | The hosted web app and its server. Runs on an always-on laptop, movable to a VPS. |
| Workspace | A separate context holding many projects, plus its own data, credentials, rules, skills and machines. |
| Project | One git repository, on GitHub or GitLab, checked out on one or more machines. |
| Machine | A computer on the user's Tailscale or local network that the hub can reach over SSH. |
| Agent | An interactive Claude Code, Codex or Antigravity session kept alive on a machine by herdr, whether or not this app runs. |
| Change | A GitHub PR, a GitLab MR, or a local branch compared with its base. |
| Finding | One review remark tied to a line, file or whole change, from AI or the user. |

### Not in scope

Multiple users, public internet access, native mobile apps, agents (AG) other than Claude Code, Codex and Antigravity, email or calendar, merging changes, and any herdr UI. The user never sees or needs herdr's own interface.

## Acceptance criteria

Each has an ID. **Live** means it only passes when shown against the real thing named, not a fake.

### Workspaces (WS)

- **WS-1** Create, rename, recolour, archive and switch workspaces under one login. Switching takes one action on desktop and at most two taps on mobile.
- **WS-2** Each workspace has its own database file. No API request scoped to one workspace can read or change another's data. Automated tests try this for every workspace-scoped route.
- **WS-3** Credentials belong to one workspace, are encrypted at rest, and are never returned by the API after saving, only a label and connection status.
- **WS-4** The screen always makes the current workspace obvious, and every link carries its workspace, so opening a link or notification lands in the right one.
- **WS-5** Add, edit and remove projects: repository, forge, base branch, Jira project keys, and checkout path per machine. The hub can suggest repositories it finds under a folder the user names on a machine.
- **WS-6** Export a workspace to one file without credentials, and import it on a fresh hub.

### Rules and skills (SK)

- **SK-1** View and edit a workspace's rules, skills and agent profiles in the dashboard.
- **SK-2** A shared library exists. Its items reach a workspace only when switched on there.
- **SK-3** Agents and reviews started in a workspace load that workspace's items and the shared items it switched on, and nothing from another workspace. **Live:** Claude on a real machine.
- **SK-4** The system never edits the user's own `~/.claude` files on any machine.
- **SK-5** Import an existing skill folder from a machine, by copy.
- **SK-6** Rules, skills and agent profiles are set for the whole workspace, and a project can optionally differ. In a project the user can replace a workspace item with its own version, add one, or switch one off. Everything else keeps following the workspace, also when it changes later. The project shows what it changes and what it inherits, and going back to the workspace's version is one action. AI reviews, follow-ups and agents that work in a project use that project's result, and nothing from another project.

### Machines (MA)

- **MA-1** List devices from Tailscale and from the local network by name, with online status. Use Tailscale when it's up, otherwise the local network. A device that isn't found can be added by address. The same device is listed once, and its pinned host key (MA-2) must match whichever way it is reached. **Live:** the user's tailnet and local network.
- **MA-2** Add a listed device to a workspace in the dashboard. The hub shows its SSH host key fingerprint for confirmation and pins it.
- **MA-3** A readiness check reports SSH, git, herdr and Claude (installed, version, logged in), each with the exact fix when it fails.
- **MA-4** One setup command, copied from the dashboard and run on a new machine, prepares it. Safe to run twice, and it prints what it changes.
- **MA-5** A workspace can have several machines and a machine can serve several workspaces, with separate herdr sessions, Claude config folders and working folders for each.
- **MA-6** A machine going to sleep and returning shows as offline then online within 30 seconds, without reloading, and nothing else in the app breaks. **Live:** two machines.

### Review (RV)

- **RV-1** One list of open changes across the workspace's projects from GitHub and GitLab: mine, awaiting my review, and others, with CI state. Local branches can be opened too. **Live:** both forges.
- **RV-2** Start an AI review of a change. It runs on a chosen machine against a clean checkout of the exact head commit, shows live progress, can be cancelled, and survives closing the browser. **Live.**
- **RV-3** The review receives the diff, the workspace's review rules and the linked Jira ticket. It reports which ticket requirements are met, partly met, missing or not verifiable.
- **RV-4** Findings have severity (critical, not blocking, nit), an explanation, evidence, and optionally a suggested fix. Each is tied to a line that exists in the diff; one that can't be placed is shown at file or change level, never dropped.
- **RV-5** Each finding can be accepted, edited, or dismissed in one action without a dialog. A dismissed finding leaves the code at once and stays in the sidebar on its own "Dismissed" tab, where it can be brought back. An open finding shows exactly what would be posted, apart from the notes that only the user sees. Decisions are saved on the hub at once as part of a pending review, survive closing the app, are the same on phone and desktop, and can be changed until submitted. Dismissed findings do not return in later reviews of the same change unless that code changed.
- **RV-6** Ask follow-ups on any finding, or on any lines the user selects, in a thread beside the code. The answer has the review's context and streams in. **Live.**
- **RV-7** "Fix this" on one or more findings starts an agent in a separate git worktree with a prompt the user can edit first. The finding links to that agent and to the resulting diff.
- **RV-8** Review by hand: unified and side-by-side diffs, syntax highlighting, expandable context, word-level changes, line and range comments, a viewed mark per file, and jumping between files, changes and findings by keyboard.
- **RV-9** Existing comments on the PR/MR appear in place. The AI is told about them and does not repeat them.
- **RV-10** Nothing reaches GitHub or GitLab until the user presses submit on a screen listing exactly what will be posted. Then accepted findings and the user's comments go up as one review on the right lines, optionally with approval or a request for changes. **Live:** sandbox repositories on both forges.
- **RV-11** If posting partly fails, the app shows what was posted and retries only the rest, with no duplicates.
- **RV-12** When new commits arrive, the app says so, shows what changed since the last look, keeps viewed marks for untouched files, and re-anchors drafts or marks them outdated.
- **RV-13** A change with 300 files and 20,000 changed lines opens to a usable first file within 2 seconds on the hub's network, and scrolls smoothly on a mid-range phone.
- **RV-14** The whole flow, from opening a change to submitting, works one-handed on a 390 px wide phone.
- **RV-15** The Reviews page opens on "To review": every open PR and MR where the user is a requested reviewer, grouped by project, newest first. The user can sort the list otherwise and narrow it to one author; both are remembered. On GitHub this includes requests to any team the user belongs to, and names the team. On GitLab it includes MRs where the user is a reviewer, and those waiting on an approval group they belong to when GitLab offers that. Each row shows title, author, age, size, CI state, and whether it is new, updated since the user's review, or already reviewed and waiting on the author. Drafts are marked and can be hidden. The list refreshes by itself, and a repository that isn't a project yet can be added from it in one step. **Live:** both forges.
- **RV-16** From that list the user can go through changes one after another: open, review with AI and by hand, submit, and continue to the next without returning to the list. An AI review can be started for one or several from the list, so results are ready when opened. Never started automatically.
- **RV-17** AI reviews follow the user's own rules by default, taken from their existing review skill and editable per workspace:
  - The whole change is reviewed at its head commit, and each finding is confirmed against the actual code or dropped.
  - Findings come only from the code. Existing comments are never repeated or built on; a possible duplicate names the comment it may repeat.
  - Each finding is one short sentence on an exact line. More detail appears only when opened.
  - Posted text is the sentence alone for critical, and starts with `[not blocking]` or `[nit]` for the others, on a line of its own as in that skill.
  - Before posting, the head commit and comments are read again. If the code changed, posting stops and says so. Findings someone else raised meanwhile are skipped and listed.
- **RV-18** The user can hide changes from the list. A "Select" button turns on selection; they pick several, a whole project, or everything older than a chosen age, then choose Hide from the actions. Hiding is private to the hub and changes nothing on GitHub or GitLab. It happens at once with Undo. Hidden changes leave the counts and notifications, stay listed under "Hidden" where they can be brought back, and return by themselves only if the user's review is requested again after hiding, marked as such.
- **RV-19** The user chooses which coding tool and model does an AI review. Claude Code, Codex and Antigravity (`agy`) are supported first, then Gemini CLI, OpenCode, Cursor and Pi. **Live** for each tool offered.
  - A machine's page shows which of them it has, their versions, and whether they are signed in where that can be told without reading credentials.
  - The workspace's settings have an "AI reviews" part: the default tool, and for each tool its own default model, and its effort where the tool has one. Models come from the tool itself where it lists them, and can also be typed.
  - Starting a review, for one change or several, first shows the machine, tool and model, filled in from the settings, so that it can start with one more press. Changing the tool fills in that tool's own default model. A change made here is for this start only and leaves the settings alone. Only what the chosen machine has can be picked, and when it lacks the default tool the page says so instead of silently taking another.
  - Rules and skills are defined once, for the workspace with optional overrides per project (SK-6), and every tool gets the same ones, whether or not it has rules or skills of its own. None is written for one tool, and a tool's own settings, rules and skills on the machine are not used. If one can't be given to a tool, the review says so instead of leaving it out silently.
  - Every tool also gets the same ticket, diff and form of answer. The review names the tool and model that made it, and follow-ups go to the same ones.
  - Each is held to the same limits as Claude: it can't write, run code of the change, or read outside the checkout and the workspace's library. A tool that can't be held to them on a machine isn't offered there, and the page says why.

### Agents (AG)

- **AG-1** Start a Claude Code, Codex or Antigravity (`agy`) agent from a project, a Jira ticket or a finding, choosing machine and optionally a new git worktree. **Live** for each tool.
- **AG-2** See every agent in the workspace across machines with its state: working, needs you, idle, done or offline. State changes appear within 2 seconds.
- **AG-3** Open an agent's live terminal with colours, scrollback and correct resizing, and type into it, on desktop and mobile. **Live.**
- **AG-4** On mobile, a proper text box for prompts, plus buttons for the keys a phone lacks (Esc, Tab, arrows, Ctrl-C, Enter), so approvals need no keyboard.
- **AG-5** Agents survive closing the browser, restarting the hub and dropped connections. The view reconnects by itself without losing or repeating output.
- **AG-6** View an agent's uncommitted and committed changes in the review screen, and send comments back to it as one prompt.
- **AG-7** Notify in the app, on desktop and on phone when an agent needs the user, finishes or fails, and when a review finishes, with optional sound. The notification opens the right place, and an approval can be answered there. Off by default per workspace, with quiet hours, and each agent can be muted.
- **AG-8** Stop an agent, and remove its worktree. Removing a worktree with uncommitted or unpushed work requires confirming what would be lost.
- **AG-9** See every session on each machine, including ones started outside the dashboard. They are matched to a workspace by project folder, and the rest are listed under "Other".
- **AG-10** One web interface for every tool: Claude Code, Codex and Antigravity look and work the same, and show messages, tool calls, diffs, progress and approvals. It is what an agent opens in. It plugs into the session that runs on the machine and never runs it: closing the page or stopping the hub changes nothing for the agent. The terminal is a fallback, one press away, for anything it can't show, and switching either way keeps the conversation and what the agent may do. Sessions started outside the dashboard open the same way, and in the terminal when their conversation can't be read. **Live** for each tool.
- **AG-11** Everything has a visible button: approve, deny, stop, model, mode, attach a file, and slash commands. No key combination is ever required.
- **AG-12** Terminals have full controls: spaces, tabs, splits, rename, move, zoom, search, copy and close, by button or touch. Closing something that is running asks first.

### Day (DY)

- **DY-1** Each workspace connects to its own Jira site and shows the user's assigned tickets by status, in the order of the team's workflow, such as To do, In progress, Code review, Done. Filters narrow the list. "Current sprint" is one of them and is on by default. **Live.**
- **DY-2** A ticket page shows its description, comments, linked changes, agents, tracked time, and its blockers, risks and people being waited on. Status can be changed from here.
- **DY-3** Log time by hand on any ticket: from its page, from the ticket list, and on the Time page by choosing the ticket from a list. This is the main way. A timer is there as an extra: at most one runs across all workspaces, and starting another stops the first and says so.
- **DY-4** Add, edit and delete time entries, and see day and week totals by ticket and project. Entries spanning midnight and daylight saving changes total correctly.
- **DY-5** Tracked time stays in this system. It is never sent to Jira.
- **DY-6** Record a blocker, a risk, or something being waited on in under 10 seconds from any screen: a line of text, plus an optional ticket, person and follow-up date.
- **DY-7** Today shows, in order: what needs the user now (agents, follow-ups due, blockers), the running timer, tickets in progress, and changes awaiting review. Each row leads straight to its action.
- **DY-8** An optional "all workspaces" Today view shows counts and titles only, grouped by workspace. It is read-only and off by default.

### Whole system (SY)

- **SY-1** Single-user login with a strong password, passkey support, rate-limited attempts, and a list of sessions that can be revoked. Every route and socket except login and health requires a session.
- **SY-2** The hub listens only on loopback or the Tailscale interface. It is served over HTTPS inside the tailnet and is never exposed publicly. In development only, the dev server may be opened on the local network over HTTP.
- **SY-3** Installable as an app on phone and desktop.
- **SY-4** The hub runs from one Docker Compose file with data in one folder. Moving that folder to another host moves the hub.
- **SY-5** Daily backups with a tested restore. Database changes migrate forward automatically after taking a backup.
- **SY-6** An audit log per workspace records everything the hub did on a machine or an outside service, without secrets.
- **SY-7** One failing machine, forge or Jira site affects only its own parts of the screen, which say what is wrong and offer a retry.
- **SY-8** Every main flow meets WCAG 2.2 AA, works by keyboard, and works in light and dark.
- **SY-9** Setup, daily use, moving hosts and recovery are documented, and the setup guide has been followed from scratch on a clean container.
- **SY-10** Every write to GitHub, GitLab or Jira, every deletion, and stopping or removing anything asks for confirmation first, naming exactly what will happen and where. Agents and background jobs cannot trigger these writes. One exception: an agent may push its branch and open a pull or merge request when the user explicitly chose that option, either after asking the user or automatically. Without that choice, it only commits.

## Done

The spec is satisfied when every criterion is marked passed in `PROGRESS.md` with evidence, and the final audit in `BUILD.md` finds nothing. Fakes, mock data, "good enough" and TODOs do not count.
