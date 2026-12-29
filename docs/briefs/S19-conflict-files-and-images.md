# S19: focus on conflicted files, and images that stay

Two requests of the user from 2026-12-29. **Branch:** `task/S19-conflict-files-and-images`, in `.claude/worktrees/s19-conflict-files`.

## 1. Conflicted files first

In the local changes of an agent that fixes conflicts, the files are in two groups:

- **Conflicts:** files that had a conflict, whether solved or not. Open, first, and each says whether conflicts are left in it.
- **Merged without conflicts:** everything else that the merge brought in. Folded away, with a count.

More than 200 files merged cleanly must not get in the way. It holds during the merge, after the merge commit, after a reload and when the hub restarts, so find out from git which files had conflicts, and don't trust what the agent says. If that can't be told, show one list as today and say why. What the agent changed beyond the merge must not hide in the folded group. Other agents keep their list as it is. It works in the side panel, in full screen and on a phone.

## 2. Images that stay

Pictures attached to a message to an agent can still be seen and opened after a reload, on another device and from the machine the agent runs on. Today their previews live in the browser's memory.

- The hub gives them through a route of the workspace, only from the folder of attachments of that agent. The client never sends a path. No `..`, no symlinks, a size limit, and only real PNG, JPEG, GIF and WebP by their content; never SVG or HTML. Send `nosniff` and a fixed content type.
- Add the route to the isolation test. If the machine sleeps or the file is gone, the message says so quietly and keeps its text.

## Rules

`docs/DESIGN.md` for all of it. The user dislikes crowded headers: no new buttons there. The next free migration, `0012`, belongs to S18, which is being built now in `packages/core/src/agents`, `apps/hub` and the settings; this should not need one. Keep changes to shared files small.
