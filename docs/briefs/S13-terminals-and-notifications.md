# S13: full terminal controls, and notifications in the app

AG-12 and AG-7 in `docs/SPEC.md`. **Branch:** `task/S13-terminals`, in `.claude/worktrees/s13-terminals`.

## 1. Terminals (AG-12)

Spaces, tabs, splits, rename, move, zoom, search, copy and close, by button or touch. Closing something that is running asks first. Each control also has a key, listed where the app lists its keys.

- Read what herdr offers for this in its current docs and in `--help` of the installed version, and use that before writing something of our own. Where herdr has the state, it stays the only place for it: the page shows what is there, also after a reload, on another device, and when it was changed elsewhere.
- The word herdr and its own terms never show in the interface or outside `packages/agent-runtime`.
- The conversation stays what an agent opens in, and the terminal the fallback (AG-10). A plain shell beside an agent opens in the agent's folder.
- Only terminals that the hub started get controls that change something. Sessions started elsewhere can be looked at as today, and nothing here may move, rename, close or resize them.
- Closing: say what is running. Closing the agent's own terminal is ending the agent, so it uses the existing dialog for that.
- Phone: everything within reach of a thumb, without a crowded header. Put rare actions in the More menu. The user has complained about clogged headers several times.
- Copy has to work over plain HTTP too: use the way that `61bdd6f` added in `packages/ui/src/command.tsx`.

## 2. Notifications in the app (AG-7)

S7 built push. Missing are notifications inside the open app, with an optional sound and a mute for each agent.

- When an agent needs the user, finishes or fails, and when a review finishes. Each opens the right place in the right workspace, and an approval can be answered there.
- The same rules as push decide what is sent: off by default per workspace, quiet hours, muted agents. Write no second set of rules. What the user is already looking at makes no notice, and a notice in the open app doesn't also arrive as push on that same device.
- Sound is off until it is switched on. Browsers block sound before the first press: handle that without an error. One sound for several at once.
- Calm: they never cover the composer or the main button, they stack to a small number, they go away by themselves unless they need an answer, and screen readers hear them politely. Nothing moves with reduced motion.

## Traps

- **Never touch the user's own sessions.** Tests use a session name and home of their own, and stop only that one. herdr's default session is the user's, on this computer and on the laptop.
- Text that comes from a terminal, such as titles, is written by programs: show it as plain text, cut to a length.
- Two devices that change the same terminal at once, and a control pressed twice, must not close or move the wrong thing: act on IDs, never on positions.
- S18 part 2 is built at the same time and adds questions, tools and workspace migration `0013`. Take no workspace migration here; a hub migration would be `0004`. Keep changes to shared files small.
- `docs/DESIGN.md` for all of it, and `docs/decisions` 0003, 0015 and 0018 for the terminals. Write new choices down as decision 0021.

## Proof to return

- Every control used in the browser at 390, 820 and 1440 px against a real terminal session of the tests' own, with touch on the phone size, and what the session itself then said.
- A session "started elsewhere" that stays exactly as it was.
- Screenshots, light and dark. What was not run for real.
