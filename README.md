# eng-system

A private, self-hosted dashboard for one engineer. `docs/SPEC.md` says what it must do.

## Requirements

- Bun 1.3.14 or newer
- Node 24 or newer, which runs Vite, Playwright and dependency-cruiser
- Chromium at `/usr/bin/chromium`, for `bun run e2e`

## Commands

Run from the root, after `bun install`.

| Command | Does |
| --- | --- |
| `bun run dev` | Hub and web app with reload, on free ports. Open the address Vite prints. |
| `bun run gallery` | A sample app built from the shared components, with invented data, for design work. Open the address Vite prints. |
| `bun run build` | Builds the web app into `apps/web/dist` |
| `bun run start` | Runs the hub, serving that build at http://127.0.0.1:4400 |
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
| `LOG_LEVEL` | `info` | `debug` (adds every request), `info`, `warn`, `error` |

## Where things live

- `apps/hub`: server. `apps/web`: browser app. `packages/*`: everything they share. `docs/ARCHITECTURE.md` describes each one.
- Endpoints shared by hub and web: `packages/contracts`
- Which package may import which: `scripts/package-boundaries.ts`. dependency-cruiser applies it to imports, `scripts/check-references.ts` to every other path
- Unit and contract tests: `*.test.ts` beside the code. Browser tests: `e2e/*.e2e.ts`
- Why things are the way they are: `docs/decisions/`
