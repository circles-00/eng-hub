# 25. Which comments on the user's own changes are unresolved

**Question.** GitHub and GitLab don't say whether a comment was answered with code. When does one still wait for the user?

**Decision.** `findUnresolved` in `core` decides it for every place that shows or counts them. A thread waits as long as the last word of somebody else in it does: it is not settled on the forge, not marked as handled in the hub, and no commit that can answer it was written after it. A thread counts once, however many comments it has.

## The date of a commit

The **author's date**, for both forges: `authoredDate` on GitHub, `authored_date` on GitLab.

- A rebase gives every commit a new commit date and keeps the author's date. With the commit date, a rebase would answer everything.
- `amend` keeps the author's date too. So does a commit that was written before the comment and pushed after it. The comment then stays unresolved, which "Mark as handled" settles.
- GitHub no longer gives a push date for commits, and GitLab's `created_at` is the commit date.
- It is the clock of whoever wrote the commit. A clock that is wrong by minutes can only matter for a comment of the same minutes.

## Commits that answer nothing

- Those with more than one parent.
- Those whose subject is Git's own for a merge (`Merge branch …`), as after a squash.
- Those whose subject says only that conflicts were fixed, such as `fix: resolve merge conflicts with main`. The hub's conflict agents are told to call such commits that.

## Cost

One more request for each change with an open comment: the newest 100 commits. With more than 100 newer ones, an older answer is not seen, and the comment stays unresolved. A change is asked about again only when the forge says it was updated, every 30 minutes while a comment waits, and when the user presses Refresh. In the background that is 10 changes in a round, and 60 when the user looks at Mine.

If the commits can't be read, the last known answer stays, or else the comment is unresolved.

## Approvals

- **GitHub:** the reviews in `latestOpinionatedReviews` that are `APPROVED`. A dismissed one is not. More are needed while `reviewDecision` is `REVIEW_REQUIRED`.
- **GitLab:** `approvedBy` and `approved`, which every edition has. `approved` is also true where no approval is needed, so nothing is shown until somebody approved.

Nothing here was tried on the real services. The documentation was read on 2026-12-29: GitHub's public GraphQL schema, and on docs.gitlab.com the pages on merge requests, their approvals and the GraphQL objects.
