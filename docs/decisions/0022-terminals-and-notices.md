# 0022: Arranged terminals, and notices in the open app

Date: 2026-12-29. Status: built in S13. For AG-12 and AG-7.

## Terminals

**Question.** Where are spaces, tabs, splits, names and zoom kept, when the page, the hub and other devices can all change or leave them?

**Decision.** On the machine, with the terminals. `herdr-core` 0.1.22 has terminals but no spaces or tabs of its own. It does keep documents with a version (`doc.get`, `doc.set`), so the arrangement is one document in the session of the workspace. A change is made on top of the version that was read, and made again when somebody else was first. The hub stores nothing of it, so there is no migration.

- **The terminals that run decide.** `arrange` in `core` leaves out what no longer runs, and gives what has no place a space of its own. So a lost or older document never hides a terminal.
- **A page asks every 2 s** while it shows terminals. Changes from elsewhere come with that.
- **Everything is by ID.** The browser makes the ID of a new shell, so a request that is sent again, also at the same time, opens no second one.
- **A shell** opens in the folder of the terminal beside it. It is known by a label. It stays when its agent stops, and is reached from the page of its machine.
- **Closing** ends the programs. The hub names those that run in the shell, and closes only when the user accepted exactly these. What started in between is asked again. An agent is never closed with a tab or space: its own terminal leads to the dialog that stops it.
- **One press closes one thing.** A held key acts once. After a terminal is closed, the next one is closed only by a press that begins once it has been in front for 600 ms. The dialog guards its button the same way whenever what it names changes.
- **Sessions started elsewhere** have search and copy only. The hub watches them (`observe`) at their own size and never asks for another; the page scrolls instead. Only typing goes over a second line, at that same size. `outside-session.test.ts` checks that nothing about them changes.
- **Keys** are single letters outside the terminal, which takes every key for itself. F6 leaves it, as before. `?` lists them.
- **Search** looks through what the browser has of the terminal, at most 5,000 lines back.

At most 60 terminals are open per workspace and machine.

## Notices

**Question.** How is the user told in the open app by the same rules as push, and not twice?

**Decision.** `createNotificationDispatcher` stays the only place that decides. What passes goes to the open pages and to push, with one ID.

- **One socket per page** (`/api/notices`) tells of all workspaces, as push does. A notice names its workspace and opens there.
- **The page says which address it shows** while it can be seen. News about that address goes nowhere. Agents had this rule already.
- **Push on the same device:** the service worker gives a push to a page that can be seen, and then shows nothing itself. The page keeps one of each ID. A hidden page leaves it to push when this browser has that, and otherwise keeps the notice and may sound.
- **An answer from a notice** goes the same way as from the page of the agent, with the ID of the question. The buttons are there only when the whole question fits, so that nobody approves the half of a command. All answers are offered or none: up to four on a page, and up to two on a device, as browsers show no more there. A cut list could lack the one that refuses.
- **An answer counts only for what stood still.** One notice slides under the pointer when another goes. So no answer works until every button of the stack has been in its place for 600 ms.
- **What waits is worked out, not stored.** The hub reads it from the agents and the questions. A page that connects gets it, also after a restart of the hub, and with every change that can end something the pages get the tags that still wait and drop the others. What the user put away stays away. An agent whose machine does not answer keeps its notice.
- **An archived workspace** tells nothing, by the same `dispatch`.
- **What waits for an answer stays** until it is answered anywhere, opened or dismissed. The rest goes after 8 s, but not while the user is at it. Three show at once, one on phones.
- **Sound** is a setting of the browser, off at first. A press anywhere makes it possible; before that, the notice comes without. One sound counts for 1.5 s, in all tabs.
