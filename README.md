# eng-system

> A private, self-hosted engineering dashboard for one developer: isolated workspaces, AI & manual code review, remote coding agents over SSH, Jira & Redmine time tracking, and calendar integration.

[![Runtime: Bun](https://img.shields.io/badge/runtime-Bun%201.3.14+-black?logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Self-hosted](https://img.shields.io/badge/deploy-Docker%20Compose%20%7C%20Bun-2496ED?logo=docker&logoColor=white)](#quick-start)

Designed for daily use on both desktop and phone (390 px+), `eng-system` brings your daily engineering workflow into one fast, local-first web app running on your own machine or home server.

---

## Features

- **Isolated Workspaces:** Keep work, client, and side-project contexts completely separated. Each workspace has its own SQLite database, encrypted credentials, colour theme, projects, rules, skills, and machines.
- **Today & Calendar:** See what needs you first: agents waiting on input, blockers & follow-ups, PRs/MRs needing your attention, active **In Progress** Jira tickets, running timer, and your schedule. When an iCalendar (`.ics`) feed is connected (Outlook, Google, Apple, or CalDAV), a full **Calendar** page unlocks with Week, Day, and Month views and one-click meeting join links.
- **AI & Manual Code Review:** Unified inbox for GitHub PRs and GitLab MRs. Run read-only AI reviews on any connected machine using Claude Code, Codex, Antigravity (`agy`), Gemini CLI, OpenCode, Cursor, or Pi against your workspace/project rules and linked Jira ticket. Accept, edit, dismiss, ask follow-ups inline, and submit only what you approve.
- **Remote Coding Agents:** Launch and monitor interactive Claude Code, Codex, or Antigravity sessions on any machine over SSH (discovered via Tailscale or LAN), with live terminal access, mobile-friendly prompt/key controls, diff inspection, and conflict/comment fixing in isolated git worktrees.
- **Tickets, Time Tracking & Redmine Sync:** Browse Jira tickets in workflow order, log time manually or with a global timer, draft time entries from your day's activity, and pull/push time logs with Redmine.
- **Local-First Security:** Password + passkey (WebAuthn) authentication, tokens encrypted at rest with a key stored outside the data directory, pinned SSH host keys, and automated daily SQLite backups.

---

## Requirements

| Setup method | Platforms | Prerequisites |
| --- | --- | --- |
| **Docker Compose** | Linux | [Docker Engine](https://docs.docker.com/engine/install/) with Compose plugin, Git |
| **Without Docker (Bun)** | Linux | [Bun](https://bun.sh) 1.3.14+, [Node.js](https://nodejs.org/) 24+, Git, OpenSSH |

- ~2 GB free disk space.
- Optional: [Tailscale](https://tailscale.com/download) if you want HTTPS access from your phone or remote machines.
- Optional (for E2E tests): Chromium at `/usr/bin/chromium`.

---

## Quick Start

Pick **AI Agent Setup**, **Docker Compose**, or **Bun directly** on a machine that stays on.

### Option A: Quick Setup with an AI Coding Agent

Paste this prompt into Claude Code, Codex, Antigravity, or Cursor to install, build, and start the hub automatically:

```text
Clone https://github.com/circles-00/eng-hub.git into ./eng-hub and set it up for me.
1. Check whether Docker Compose or Bun (1.3.14+) + Node (24+) is installed on this machine, and pick the best available method (prefer Docker Compose on Linux if available, otherwise install Bun 1.3.14+ and run without Docker).
2. If using Docker Compose and Tailscale is not installed, remove the tailscaled.sock volume mount from docker-compose.yml before running `docker compose up -d --build`.
3. If running without Docker, run `bun install --frozen-lockfile`, `bun run build`, and start the hub with `bun run start` (or offer to set up a systemd service on Linux).
4. Extract and print the one-time `setupCode` from the hub logs along with the local URL (http://localhost:4400) so I can finish first-time sign-in in my browser.
5. Do not invent credentials or connect external services automatically; stop once the hub is healthy and ready for first sign-in.
```

---

### Option B: Docker Compose (Recommended on Linux)

1. **Clone the repository:**

   ```sh
   git clone https://github.com/circles-00/eng-hub.git eng-hub
   cd eng-hub
   ```

2. **Optional (if this host does not run Tailscale):**  
   Remove the `tailscaled.sock` line under `volumes` in `docker-compose.yml` so Docker does not create an empty directory in its place.

3. **Build and start the hub:**

   ```sh
   docker compose up -d --build
   ```

4. **Grab your one-time setup code:**

   ```sh
   docker compose logs hub | grep setupCode
   ```

5. Continue to [First-Time Setup](#first-time-setup).

Data is persisted beside `docker-compose.yml` in `./data` (SQLite databases & daily backups) and `./secrets` (`hub.key` for encrypted tokens + `machines.key` for SSH).

---

### Option C: Without Docker (Linux)

1. **Install Bun 1.3.14+ and Node 24+:**

   ```sh
   curl -fsSL https://bun.com/install | bash -s "bun-v1.3.14"
   ```

   Open a new terminal so `bun` is on your `PATH`.

2. **Clone, install, and build the web app:**

   ```sh
   git clone https://github.com/circles-00/eng-hub.git eng-hub
   cd eng-hub
   bun install --frozen-lockfile
   bun run build
   ```

3. **Start the hub:**

   ```sh
   bun run start
   ```

   Watch the startup log for `setupCode`.

4. Continue to [First-Time Setup](#first-time-setup).

Databases and backups are stored in `./data`, and encryption/SSH keys are generated in `~/.config/eng-system/`.  
For running automatically on boot with `systemd`, see [docs/guide/setup.md](docs/guide/setup.md).

---

## First-Time Setup

1. **Open the dashboard** at <http://localhost:4400>  
   *(Use `localhost` rather than `127.0.0.1` if you plan to register a passkey, as WebAuthn requires a domain name.)*
2. **Enter your `setupCode`** from the hub logs and set your password.  
   *(Optionally add a passkey afterwards under **My account → Sign-in**.)*
3. **Create your first workspace** (e.g., `Work` or `Personal`) and pick a workspace colour.
4. **Connect your tools** (all optional, enable only what you use):
   - **GitHub / GitLab / Jira / Redmine** → **Setup → Connections**
   - **Calendars (Outlook, Google, Apple, ICS/CalDAV)** → **Workspace → Settings → Integrations** *(enables the Schedule panel on Today and unlocks the Calendar page)*
   - **Machines** → **Setup → Machines → Add machine** *(copy and run the printed setup command on any Linux machine you want to run reviews or agents on, then verify its SSH fingerprint)*
   - **Projects** → **Setup → Projects** *(link repositories, base branches, Jira keys, and local checkout paths)*
5. **Phone & remote access (optional):**  
   Follow [docs/guide/devices.md](docs/guide/devices.md) to expose the hub over Tailscale HTTPS and install it as a PWA on your phone.

---

## Configuration

Set environment variables in a `.env` file in the project root (read by both Docker Compose and Bun). Invalid values fail fast on startup.

| Variable | Default | Description |
| --- | --- | --- |
| `HUB_HOST` | `127.0.0.1` | Bind address (IP or `localhost`) |
| `HUB_PORT` | `4400` | HTTP port (`0` picks any free port) |
| `HUB_ORIGIN` | *(none)* | External `https://` origin when accessed from other devices |
| `HUB_DATA_DIR` | `./data` | Directory for SQLite databases and automated backups |
| `HUB_KEY_FILE` | `~/.config/eng-system/hub.key` | Encryption key for stored tokens (must be outside `HUB_DATA_DIR`) |
| `HUB_TAILSCALE` | `tailscale` | Path to the Tailscale CLI binary |
| `HUB_LOCAL_NETWORK` | `auto` | LAN discovery range: `auto`, `off`, or CIDRs like `192.168.1.0/24` (max 512 IPs) |
| `HUB_SSH_PORT` | `22` | SSH port used when connecting to machines |
| `HUB_IN_CONTAINER` | `no` | Set `yes` to connect to the host machine over SSH as well |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, or `error` |

---

## Development

Run all commands from the repository root after `bun install`:

| Command | Description |
| --- | --- |
| `bun run dev` | Start hub (port `24400`) + Vite web app with hot reload. Use `HUB_PORT=0` for a second instance |
| `bun run gallery` | Launch the standalone UI component gallery with sample data |
| `bun run build` | Build the web frontend into `apps/web/dist` |
| `bun run start` | Run the hub serving the built web app on `http://127.0.0.1:4400` |
| `bun run check` | Run Biome lint/format check, TypeScript typecheck, dependency rules, and unit/contract tests |
| `bun run format` | Auto-format and fix simple lint issues with Biome |
| `bun run e2e` | Build and run Playwright E2E tests across phone, tablet, and desktop viewports |
| `bun run backup` | Snapshot all databases into `data/backups` |
| `bun run restore` | List backups, or pass a backup folder to restore it |
| `bun run reset-password` | Generate a new password and sign out all devices (`--remove-passkeys` also clears passkeys) |

### Project Structure

```text
apps/
  hub/          # Bun HTTP/WebSocket server, MCP server, schedulers & SQLite orchestration
  web/          # React + TanStack Router + TanStack Query frontend
packages/
  contracts/    # Shared Zod route contracts between hub and web
  core/         # Domain logic (workspaces, reviews, agents, day, time, calendars, redmine)
  db/           # Drizzle ORM schemas, migrations, and encrypted secret storage
  ui/           # Design system components and CSS tokens
  forge/        # GitHub & GitLab clients
  jira/         # Jira Cloud client
  redmine/      # Redmine client
  calendar/     # Secure HTTPS ICS feed fetcher
  machines/     # SSH discovery, trust, and command execution
  review-tools/ # Sandboxed AI code review runners
  agent-runtime/# Remote interactive terminal & agent session runtime
  diff/         # Diff parsing and rendering utilities
  testing/      # Shared fakes and contract test suites
docs/
  guide/        # End-user setup, daily use, devices, terminals, backups & troubleshooting
  decisions/    # Architecture Decision Records (ADRs)
```

---

## Documentation

- [User Guide](docs/guide/README.md): Setup, phone/Tailscale access, daily workflow, terminals, backups, and troubleshooting
- [Architecture](docs/ARCHITECTURE.md): Package boundaries, security model, and code conventions
- [Design System](docs/DESIGN.md): UI/UX principles, tokens, and responsive layout rules
- [Specification](docs/SPEC.md): Product acceptance criteria

---

## Security & Backups

- **Credentials never leave the hub:** API tokens and calendar feed URLs are encrypted at rest with `hub.key` and never returned by the API after saving.
- **Keep keys separate from backups:** Copying `data/` does not copy `hub.key` or `machines.key`. Back up your key folder separately (see [docs/guide/backups.md](docs/guide/backups.md)).
- **Machine isolation:** Workspaces on the same machine have separate working directories and tool configs, but run under the same OS user. Use separate OS users or machines if strict OS-level isolation is required.

---

## Platform Support, Maintenance & License

- **macOS:** Not supported and will never be supported. If anyone wants to add or maintain macOS support in their own fork, they are welcome to.
- **Maintenance:** This is a personal project built for personal use and will not be actively maintained.
- **License:** Released under the [MIT License](LICENSE).
