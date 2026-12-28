# 0011: Machines and libraries are kept in databases

Date: 2026-12-28. Status: accepted by the S2 builder, to be confirmed.

ARCHITECTURE.md puts machines in `hub.sqlite`, and rules and skills in folders under `data/`. S2 does both differently.

## Machines belong to a workspace

Each workspace's own database has its machines. A machine that serves two workspaces is two records, each with its own user name, pinned key and folder.

- No route can reach a machine of another workspace, because its record is in a database the request never opens.
- A change and its audit entry are saved together.
- A key that changed is confirmed once in each workspace. That is the price.

Only when a machine is added, the hub looks through the other workspaces for one with the same device and user. The first uses the machine's own `~/.claude`, and later ones get a Claude folder of their own. The API says only which folder this workspace got.

## Rules, skills and agent profiles are records

An item is one JSON record with all its files, at most 100 files and 1 MB. A workspace's items are in its database, and shared ones in `hub.sqlite`.

- Backups and migrations of the databases cover them.
- No path of an imported file ever becomes a path on the hub.
- They can't be edited on the hub's disk with another program. The dashboard is the editor.

## What machines get

`~/.local/share/eng-system/<workspace>/library/` is replaced as a whole. It is a Claude plugin with `skills/` and `agents/`, for `--plugin-dir`. Plugins can't hold rules, so they are in `rules.md`, for `--append-system-prompt-file`. `claude plugin validate --strict` accepts the result.

## The socket

`/api/w/:workspaceId/live` tells open pages what changed. It passes the same session, origin and workspace checks as every route. The session is looked up again before each event and every 5 seconds, so signing out ends it. Later slices add event types to `liveEventSchema`.
