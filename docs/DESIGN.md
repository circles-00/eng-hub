# Design

A working tool used many times a day, often for thirty seconds on a phone. It should feel like a well-made editor: quiet, dense, quick, and obvious about what needs you.

## Principles

1. **The work is the interface.** Diffs, terminals and tickets get the space. Chrome is thin.
2. **Always know where you are.** Each workspace has a colour. It fills the sidebar and colours the main button and selected items, so a glance tells job from side project. It never signals a status.
3. **Show what needs you first.** Lists are ordered by what the user should do next, not by type.
4. **One main action per screen.** On mobile it sits within thumb reach.
5. **Never lose work.** Drafts save as typed and survive reloads, reconnects and app restarts.
6. **Confirm, then say what happened.** Decisions, deletions and anything sent to another service ask first and show the result after. See Confirmation.

## Foundations

**Type.** IBM Plex Sans for the interface, IBM Plex Mono for code, terminals and IDs only. Self-hosted. Sizes: 13 (smallest), 15 (default on desktop), 16 (default on mobile and all inputs), 18 (section), 24 (page title). Line height 1.5 for text. Weights 400, 500 and 600; bold marks the one thing to read first in a row, not everything. Numbers in tables and timers are tabular.

**Colour.** The page is softly tinted and content sits on clean white (or lighter dark) panels, so areas separate at a glance. Starting tokens, tuned until contrast passes:

| Token | Light | Dark |
| --- | --- | --- |
| `bg` | `#F3F3F0` | `#131413` |
| `panel` | `#FFFFFF` | `#1D1F1E` |
| `line` | `#DEDFDA` | `#343735` |
| `text` | `#191B1A` | `#EEF0ED` |
| `text-muted` | `#565B58` | `#ABB1AD` |
| `danger` | `#A8221B` | `#F2938C` |
| `warn` | `#855600` | `#E3B45C` |
| `ok` | `#1E6E42` | `#7CC79A` |
| `info` | `#1D5FBF` | `#7DB0F5` |

Workspace colours, chosen from six: cobalt, teal, indigo, plum, magenta, graphite. None is close to danger, warn or ok. Each has a strong shade for the sidebar and main button, a soft shade for selected rows, and readable text on both, checked by a test.

Status colours come with a soft background when the user must act (needs you, critical, failed) and as plain icon and text otherwise. Colour never carries meaning alone.

**Buttons.** Three clear levels: main (filled with the workspace colour, one per screen), normal (visible fill and border), quiet (text only, for minor actions). Two colours are reserved for meaning, in every workspace: **green** for accepting and approving, **red** for deleting, dismissing, stopping and anything destructive. On the page they are normal buttons with a coloured label, border and soft fill; in the confirmation dialog the final button is filled. Both have an icon, so they don't rely on colour. In dark mode they use deeper, calmer green and red fills that suit the dark panels, not bright pastel blocks, with contrast still passing. 36 px high on desktop, 48 px for the main action on phones, weight 600. Every button looks pressable without hovering.

**Hover, pressed, focus.** Everything clickable answers the pointer at once (120 ms) and in the same way everywhere. Buttons shift one clear step in fill and border, and one more when pressed. Rows get a soft tint of the workspace colour and their title takes the link colour. Sidebar items lighten, and the selected one stays distinct from a hovered one. Green and red actions deepen in their own colour. Links gain an underline. Nothing moves, grows or changes weight, and things that can't be clicked never react. Focus is a visible 2 px ring, separate from hover. On touch, only the pressed state shows.

**Text colours.** Four levels, each with a job: `text` for titles and what must be read, a slightly softer body colour for longer text, `text-muted` for details such as times and names, and the link colour for anything that opens something. Ticket keys, file names and branches use one consistent colour in mono so they can be found at a glance. Status words take their status colour. Muted text still passes AA on panels, tints and hovered rows. Never pure black or pure white.

**Space.** Steps of 4 px. Desktop rows are 44 px, or 56 px with a second line. Code and dense tables may be tighter. Touch targets at least 44 px. Corners are 6 px on controls and 10 px on panels and overlays. Shadows on overlays only. Separate groups with space first, then one panel per group. Panels never nest. Content never floats on the page: apart from the page header, all text sits inside a panel with a background and border, lined up to one left edge with even padding. Messages in a thread each have their own soft background.

**Motion.** 120 to 180 ms, only to show where something came from or went. None with reduced motion. Never animate a list the user is reading.

**Icons.** One set (Lucide), 16 or 20 px, with a text label unless the meaning is universal and a tooltip exists.

## Layout

**Desktop**
```
┌────────────┬─────────────────────────────────────┐
│ Work     ▾ │ Reviews                 ⌘K  ● 0:42  │
│            ├─────────────────────────────────────┤
│ Today    3 │                                     │
│ Reviews  5 │  page content on panels             │
│ Agents   1 │                                     │
│ Tickets    │                                     │
│            │                                     │
│ Machines   │                                     │
│ Settings   │                                     │
└────────────┴─────────────────────────────────────┘
```
Every section is its own page with its own address, reached from a labelled sidebar in the workspace colour. The daily work comes first, then "Setup" and "Workspace" as named groups. Counts show only what needs the user. Opening a review or agent gives it the full width: the sidebar shrinks to icons, and side panels resize, collapse and remember it.

**Mobile**
```
┌────────────────────┐
│ Workspace ▾   0:42 │  coloured bar
│                    │
│ one thing          │
│                    │
│ [ main action    ] │
│ Today Review Agents│  bottom tabs, plus More
└────────────────────┘
```
Mobile screens are designed for the phone, not squeezed from desktop. Details open as full screens or bottom sheets. The Back gesture always does what is expected.

## Key screens

**Reviews.** Opens on "To review", grouped by project with a count per project. Other tabs: Mine, All open, Hidden. "Select" shows checkboxes and an action bar ("4 selected": Hide, Start AI review, Cancel), at the bottom on phones. Shift-click selects a range on desktop. Each row leads into the review, and the review's header has previous and next with "3 of 11".

**Review, desktop.** Files on the left with counts of findings and a viewed mark. Diff in the middle. The thread for the selected finding or lines on the right. Findings sit at their line as one compact row (severity, first sentence) and expand in place. AI and human remarks are clearly told apart by label. Keys: `j`/`k` change, `n`/`p` finding, `]`/`[` file, `v` viewed, `c` comment, `a` accept, `e` edit, `x` dismiss, `?` help.

**Review, mobile.** Starts with a summary: verdict, ticket coverage, findings by severity. Then one file at a time, unified, wrapping by default with a toggle. Tap a line to comment, long-press and drag for a range. A bottom bar moves between findings and files, and shows the draft count. Accept and dismiss are buttons; swipes may duplicate them but are never the only way.

**Pending review.** Accept and dismiss act at once and move to the next finding; pressing again undoes it. An accepted one stays marked at its line. A dismissed one leaves the code and moves to the "Dismissed" tab of the comments. Nothing leaves the hub yet. A bar that is always visible shows the state ("6 accepted, 2 dismissed, 3 undecided") and holds the one main button, "Review and submit".

**Submit.** This screen is the confirmation for a review, so no second dialog follows. A plain list of exactly what will be posted, grouped by file, each editable or removable, then the verdict and one submit button.

**Agent.** The conversation first: messages, steps as one line that opens, changes in the diff viewer, and the plan. The conversation, tables, code, diffs, questions and prompt box fill the panel's full width, with no centred column or maximum line width; wide tables scroll inside themselves. One button shows the terminal of the same session, with key buttons. Desktop: beside its changes. Mobile: on top, with the prompt box fixed above the keyboard. Stop, mode, model, attach and commands are buttons under the prompt box, and nothing needs a key combination. A "needs you" state shows the last output and the likely keys at once.

**Today.** One ordered list, not a grid of cards. Each row: what it is, why it is here, one action. When empty, it says you are clear and offers the next ticket.

**Tickets.** One panel per status, in the order of the team's workflow. The filters sit above in one panel: search, "Current sprint" (on by default), status and project. When something is hidden the panel says how much and has "Show all". On phones the filters take two rows.

**Log time.** The main way to track time, and the same form everywhere: ticket, time spent with a few common amounts, day, optional start and note. The timer is a quiet extra beside it. An entry without a start never shows a time of day.

**Confirmation.** One dialog, used the same way everywhere, for: every write to GitHub, GitLab or Jira, every deletion, stopping an agent, and removing or revoking anything. It says exactly what will happen, to what, and where ("Post 4 comments to web #1284 on GitHub"), and whether it can be undone. The final button repeats the action, never "OK" or "Yes". Enter confirms and Esc cancels, except that destructive actions start with Cancel focused. On phones it is a bottom sheet. If something changed since the dialog opened, it says so instead of continuing. Things that are private and easily reversed don't ask: accepting, editing or dismissing a finding, logging time, starting a timer, marking a file viewed, typing drafts, filters and view settings.

**Quick add.** `⌘K` on desktop, a button on mobile. Typing `waiting on Ana for API keys, friday` is understood and shown as editable fields before saving. Parsing is local and predictable, not AI.

## States

Every screen is designed for: first use, loading, empty, partial failure, offline, full, and very long content. Loading keeps the layout still. Errors say what failed, whether anything was lost, and what to do. First use leads to the one next step.

## Words

Plain and short, in sentence case. Buttons say what they do: "Post 4 comments", not "Submit". No exclamation marks, no jokes in errors, no "AI-powered". Never show internal terms such as herdr, session ID or job.

## Not allowed

These are what make generated interfaces look generated. Any one of them fails design review:

- Rows of stat cards, or cards inside cards
- Gradients, glows, glass blur, or purple as the default accent
- Emoji or sparkle icons, including to mark AI
- A coloured stripe down the side of a card
- Pills on everything; a badge must answer a question
- Tiny uppercase spaced-out headings, or centred text in tool screens
- Titles that repeat the navigation, or subtitles that explain the obvious
- Hover-only actions, toasts for things already visible, spinners over whole pages
- Default component library styling, or sample data left in the product

## Design review

Done by someone other than the builder, by looking at real screenshots with realistic data, not by reading code.

1. Capture each changed screen at 390×844, 820×1180 and 1440×900, light and dark, in its main states, with long names and large counts.
2. Do the task by clicking and typing, using touch emulation for mobile. Count the steps.
3. Compare with this file, then answer: Is the next action obvious within two seconds? What could be removed? Does anything jump, clip, overlap or wrap badly? Would a careful designer ship this?
4. Any "not allowed" item, broken state, contrast failure or unclear main action fails it. Failures name the screen, the problem and the expected result.
