# eng-system

A private, self-hosted dashboard for one engineer. `docs/SPEC.md` says what it must do.

**To install and use it, read the [guide](docs/guide/README.md)**: setup, phone, daily use, terminals, backups, and what to do when something fails. This page is for working on the code.

## Requirements

- Bun 1.3.14 or newer
- Node 24 or newer, which runs Vite, Playwright and dependency-cruiser
- Chromium at `/usr/bin/chromium`, for `bun run e2e`

## Commands

Run from the root, after `bun install`.

| Command | Does |
| --- | --- |
| `bun run dev` | Hub and web app with reload. Open the address Vite prints. The hub is on port 24400 at every start, so that connected terminals keep working. A second one at the same time needs `HUB_PORT=0` (any free port) or another port |
| `bun run gallery` | A sample app built from the shared components, with invented data, for design work. Open the address Vite prints. |
| `bun run build` | Builds the web app into `apps/web/dist` |
| `bun run start` | Runs the hub, serving that build at http://127.0.0.1:4400 |
| `bun run backup` | Saves a copy of all databases in `data/backups`, as the hub does each day |
| `bun run restore` | Lists the backups. With the folder of one, puts it back |
| `bun run reset-password` | For a lost password: sets a new one, prints it and signs every device out |
| `bun run check` | Format, lint, types, dependency rules, unit and contract tests |
| `bun run format` | Fixes formatting, import order and simple lint problems |
| `bun run e2e` | Builds, then runs Playwright at phone, tablet and desktop sizes. A skipped test fails it. |

Bun runs the hub's TypeScript directly, so the hub has no build step.

## Hub settings

Environment variables. A wrong value stops the hub at start and names the setting.

| Name | Default | Values |
| --- | --- | --- |
| `HUB_HOST` | `127.0.0.1` | An IP address or `localhost` |
| `HUB_PORT` | `4400` | `0` picks a free port, printed in the log |
| `HUB_ORIGIN` | none | The `https://` address browsers use, when they are not on this computer |
| `HUB_DATA_DIR` | `data` in this repository | The folder for databases and backups |
| `HUB_KEY_FILE` | `~/.config/eng-system/hub.key` | The key that encrypts saved tokens. Made on the first start. Must be outside the data folder |
| `HUB_TAILSCALE` | `tailscale` | The Tailscale program that lists your devices |
| `HUB_LOCAL_NETWORK` | `auto` | Where to look for devices without Tailscale: `auto` (the private networks its network cards are on), `off`, or networks such as `192.168.1.0/24,10.0.5.0/24`, with at most 512 addresses together |
| `HUB_SSH_PORT` | `22` | Where SSH listens on every machine |
| `HUB_IN_CONTAINER` | `no` | `yes` makes the hub use SSH for its own computer too |
| `LOG_LEVEL` | `info` | `debug` (adds every request), `info`, `warn`, `error` |

Copying the data folder does not copy the key. Without the key everything else still works, but each saved token must be replaced.

`machines.key` beside it is the SSH key that lets the hub into your machines. Whoever has it can run commands there as you. It is made on the first start too, and a hub without it needs the setup command run again on each machine.

## Machines

The hub needs OpenSSH on its own computer. It finds your devices on Tailscale and on its local network, and uses Tailscale when both work. Under Machines, Add machine shows a command to run on the new machine, then asks you to compare its fingerprint. A device that isn't listed can be added by address.

While that page is open, or when you ask, the hub looks for SSH on up to 254 addresses of its own network. It never signs in to a device you didn't add. Names on the local network need Avahi on a Linux hub. Without it, and on macOS, devices show their address.

Workspaces on one machine have separate folders and Claude settings, but run as the same user. An agent of one could read the files of another. Use separate machines or users where that matters.

## First start

While no password is set, each start prints a `setupCode` in the log (not when `LOG_LEVEL` is `error`). Open the hub, enter the code and choose a password. Use `http://localhost:4400` instead of `127.0.0.1` if you want a passkey, because passkeys need an address with a name.

## Lost password

On the machine that runs the hub, run `bun run reset-password` with the same `HUB_DATA_DIR` as the hub, if you set one. It prints a new password and signs every device out. The hub can keep running. Passkeys keep working and are listed. If someone else may have added one, run `bun run reset-password --remove-passkeys`, which removes them all. Sign in, then choose your own password under Sign-in.

## Changing a database

Edit `packages/db/src/hub/schema.ts` or `packages/db/src/workspace/schema.ts`, then run `bun run --filter @eng/db migrations` and commit what it writes. The hub applies it at the next start, after saving a copy of each database in `backups/`.

## Where things live

- `apps/hub`: server. `apps/web`: browser app. `packages/*`: everything they share. `docs/ARCHITECTURE.md` describes each one.
- Endpoints shared by hub and web: `packages/contracts`
- Which package may import which: `scripts/package-boundaries.ts`. dependency-cruiser applies it to imports, `scripts/check-references.ts` to every other path
- Unit and contract tests: `*.test.ts` beside the code. Browser tests: `e2e/*.e2e.ts`
- Why things are the way they are: `docs/decisions/`
