# Design

A working tool used many times a day, often for thirty seconds on a phone. It should feel like a well-made editor: quiet, dense, quick, and obvious about what needs you.

## Principles

1. **The work is the interface.** Diffs, terminals and tickets get the space. Chrome is thin.
2. **Always know where you are.** Each workspace has a colour. It fills the workspace bar and appears nowhere else as decoration. A glance tells job from side project.
3. **Show what needs you first.** Lists are ordered by what the user should do next, not by type.
4. **One main action per screen.** On mobile it sits within thumb reach.
5. **Never lose work.** Drafts save as typed and survive reloads, reconnects and app restarts.
6. **Say what happened.** Outside actions show a preview before and a result after. Prefer undo to confirmation, except where something can't be undone.

## Foundations

**Type.** IBM Plex Sans for the interface, IBM Plex Mono for code, terminals and IDs only. Self-hosted. Sizes: 12, 13, 14 (default on desktop), 16 (default on mobile and all inputs), 20, 26. Weights 400, 500 and 600. Numbers in tables and timers are tabular.

**Colour.** Neutrals plus meaning. Starting tokens, tuned until contrast passes:

| Token | Light | Dark |
| --- | --- | --- |
| `bg` | `#FFFFFF` | `#161716` |
| `surface` | `#F4F5F3` | `#1E201F` |
| `line` | `#DCDEDA` | `#323533` |
| `text` | `#1B1D1C` | `#E9EBE8` |
| `text-muted` | `#5D625F` | `#A0A6A2` |
| `action` | `#1D5FBF` | `#7DB0F5` |
| `danger` | `#B3261E` | `#F2938C` |
| `warn` | `#8A5A00` | `#E3B45C` |
| `ok` | `#1E6E42` | `#7CC79A` |

Workspace colours, chosen from six: rust, ochre, moss, teal, plum, slate. Each has light and dark versions with a readable text colour, checked by a test. Colour never carries meaning alone; pair it with text or a shape.

**Space.** Steps of 4 px. Desktop rows are 32 to 36 px, touch targets at least 44 px. Corners are 4 px on controls and 8 px on overlays. Shadows on overlays only. Separate content with space and hairlines before reaching for boxes.

**Motion.** 120 to 180 ms, only to show where something came from or went. None with reduced motion. Never animate a list the user is reading.

**Icons.** One set (Lucide), 16 or 20 px, with a text label unless the meaning is universal and a tooltip exists.

## Layout

**Desktop**
```
┌──┬──────────────────────────────────────────────┐
│W │ Today  Reviews  Agents  Tickets   ⌘K  ● 0:42 │
│o ├──────────┬────────────────────────┬──────────┤
│r │ files    │ diff                   │ thread   │
│k │          │                        │          │
└──┴──────────┴────────────────────────┴──────────┘
```
The left bar carries the workspace colour and switcher. Side panels resize and collapse, and remember it. Projects, machines, rules and settings sit behind the workspace menu.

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

**Review, desktop.** Files on the left with counts of findings and a viewed mark. Diff in the middle. The thread for the selected finding or lines on the right. Findings sit at their line as one compact row (severity, first sentence) and expand in place. AI and human remarks are clearly told apart by label. Keys: `j`/`k` change, `n`/`p` finding, `]`/`[` file, `v` viewed, `c` comment, `a` accept, `e` edit, `x` dismiss, `?` help.

**Review, mobile.** Starts with a summary: verdict, ticket coverage, findings by severity. Then one file at a time, unified, wrapping by default with a toggle. Tap a line to comment, long-press and drag for a range. A bottom bar moves between findings and files, and shows the draft count. Accept and dismiss are buttons; swipes may duplicate them but are never the only way.

**Submit.** A plain list of exactly what will be posted, grouped by file, each editable or removable, then the verdict and one submit button.

**Agent.** Desktop: terminal beside its changes. Mobile: terminal on top, prompt box fixed above the keyboard, key buttons above that. A "needs you" state shows the last output and the likely keys at once.

**Today.** One ordered list, not a grid of cards. Each row: what it is, why it is here, one action. When empty, it says you are clear and offers the next ticket.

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
