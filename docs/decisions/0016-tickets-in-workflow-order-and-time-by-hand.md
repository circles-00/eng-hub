# 16. Tickets in workflow order, and time logged by hand

**Question.** Where does the order of the ticket groups come from, how does the hub know the current sprint, and what is a time entry without a start?

Nothing here was tried on a real Jira site: the tests use a local server that follows the documentation, read on 2026-12-28.

## Order

- Each project's order is that of its board: the columns, and the statuses within each. The board that lives in the project comes before one that only shows it, then scrum, team-managed and Kanban, then the oldest.
- Without a board, or without permission to see it, statuses are ordered by category and then as Jira lists them for the project.
- Several projects, boards or sites give one order. The longest workflow leads. Each status of the others stays between its own neighbours, and among those is placed by category. Statuses with the same name are one group.
- The hub remembers this for an hour in memory. An old answer is used while a new one is read, and a slow first answer holds the tickets up for at most 3 seconds. The page then asks again every 2 seconds until Jira has answered, and takes over the order. "Refresh" on Tickets reads it again at once.

## Current sprint

A second search with `sprint in openSprints()` finds the user's tickets of current sprints, finished ones included, so "Done" shows as on the board. Other finished tickets are not listed. When Jira refuses this search, every ticket shows and the page says so. The board says whether a project has sprints at all.

## Time without a start

It is stored as a calendar day and an amount, never as an invented start. It counts whole on that day in every time zone, also on days of 23 or 25 hours, and is never split at midnight. With a start, the entry has a start and end in UTC and totals are cut at midnight, as before.

## Adding time once

The form makes the ID of the entry when it opens and sends it with every try. The hub adds an entry only when it doesn't know the ID, so a try whose answer got lost doesn't count twice. A known ID is answered with the entry as it is and changes nothing, because a late request must not undo a later edit. When that differs from the form, the form saves its text as an edit, so the last thing on the screen wins. The hub keeps the IDs of deleted entries, and refuses them. IDs mean nothing outside their workspace.

## What the documentation says

- Boards, their configuration and sprints accept basic authentication with an ordinary API token. They return what the account may view, and 403 without a Jira Software licence. A board the user can't view gives 404.
- `configuration` lists columns "in the order defined in the column configuration", with only the IDs of statuses. `project/{key}/statuses` gives their names and needs Browse projects.
- API tokens have no hourly points quota, only limits per second, and get 429 with `Retry-After`.
- `GET /rest/agile/1.0/sprint/{id}/issue` stops on 30 January 2027, so it is not used.
- Not documented: what Jira answers when a board has no sprint feature. The hub takes a refusal (400) as "no sprints".

Pages: Jira Software Cloud REST API (board, sprint), Jira Cloud platform REST API v3 (issue search, projects), rate limiting, JQL functions and fields.
