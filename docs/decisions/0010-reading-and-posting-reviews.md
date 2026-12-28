# 10. Reading and posting reviews on GitHub and GitLab

**Question.** How does the hub find the changes that wait for the user, and post a review exactly once, when either side can fail at any step?

**Decision.** Both forges sit behind the `Forge` port. A review is first built where only the user can see it, then published in one request. Progress is saved before each step that can't be repeated blindly. Nothing here was tried on the real services: the tests use local servers that follow the documentation, read on 2026-12-28.

## Finding changes

- **GitHub:** `review-requested:@me` includes requests to the user's teams. A change leaves that search once the user has reviewed it, so a second search, `reviewed-by:@me`, finds those that wait on the author.
- **GitLab:** changes where the user is a reviewer. The to-do gives the time of the last request, which also shows that a review was requested again.
- **GitLab approval groups:** the approval rules that name them need Premium. The Free tier offers nothing usable, so nothing is shown there. Where rules are readable, the hub looks only in repositories added as projects, at the first 50 open merge requests.

## Posting

- **GitHub:** a pending review is created, filled and submitted. It has an ID, so after a lost answer the hub reads its state. If it was not submitted, the hub deletes it and starts again. GraphQL is used because REST can't comment on a whole file. The summary and comments on the whole change share the review's body.
- **GitLab:** draft comments are saved, checked and published together, then the approval is sent with the reviewed commit. GitLab doesn't say which draft became which comment, so the hub recognises them by author, place and text among comments newer than the last one before. One that can't be found is reported as unconfirmed and never sent again by itself.
- Unpublished comments the user already has on the forge stop the posting, because publishing would take them along. So do lines that GitLab would run as a command, such as `/merge`.
- After a crash nothing continues by itself. The user chooses to continue or stop.

## Smallest token permissions

| Forge | To read | To post |
| --- | --- | --- |
| GitHub, fine-grained | Pull requests, Contents and Commit statuses: read. Organization Members: read, for team names | Pull requests: write |
| GitHub, classic | `repo`, and `read:org` for team names | the same |
| GitLab | `read_api` | `api` |

## What the documentation leaves unclear

- GitHub: whether a fine-grained token can see check runs. If not, CI shows as unknown.
- GitHub: whether a review that only comments or requests changes needs a body, and the names of GraphQL error types.
- GitLab: what the hub's queries cost against the complexity limit of 250, and how soon published drafts can be read. The hub looks a second time after a short wait.
- GitLab: requesting changes needs Premium and the right to approve. The hub reads the reviewer's state afterwards, and says so when it was not recorded.

## Pages

- docs.github.com: searching issues and pull requests; REST pulls, reviews, review comments, repository contents and rate limits; GraphQL pulls reference, public schema and rate limits; permissions for fine-grained tokens; OAuth scopes; reviewing proposed changes.
- docs.gitlab.com, API: draft notes, merge requests, discussions, notes, approvals, to-dos, repository files, projects, REST and its troubleshooting, GraphQL and its reference.
- docs.gitlab.com, user: merge request reviews, quick actions, token scopes, fine-grained and personal access tokens, rate limits.
