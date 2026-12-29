# 0021: Findings to fix and questions to the user, over the hub's tools

Date: 2026-12-29. Status: part 2 of S18 built. Adds to 0020.

**Question.** An agent or a terminal should work through the open findings of its change, and ask the user something and wait. How long may such a call wait, and what happens to an answer that comes too late?

**Decision.** A question is a record in the workspace, and a call only waits for it. So a call that ends, a client that leaves and a hub that restarts lose nothing: `read_answer` gets the answer later.

## How long a call may wait

| | Documented | Measured, with a stand-in for the model |
| --- | --- | --- |
| Claude Code 2.1.358 | 60 seconds to begin an answer, 5 minutes without a sign of life, about 28 hours in all. After 2 minutes the call goes on in the background | Without progress it gave up after 60 seconds. With progress every 10 seconds it waited 400 seconds and got the answer |
| Codex 0.180.0 | `tool_timeout_sec`, 60 seconds by default | It gave up after 300 seconds, with progress and without. With `tool_timeout_sec=3600` it waited 330 seconds and got the answer |
| Antigravity 1.6.4 | 180 seconds, `timeoutSeconds` changes it | Not measured, as it needs a sign-in |

- Agents of the hub and Claude Code in a terminal wait until the question ends, with progress at once and every 10 seconds. The hub starts Codex with a limit of 25 hours.
- Every other client waits 50 seconds, because the lowest documented limit is 60. Then it hears that there is no answer yet, with the ID. Claude Code is known by its `User-Agent`. A client that pretends to be it only waits longer itself.

## Questions

- One asker has three open questions at most. Asking the same again while it is open gives the same question, so a client that tries again doesn't ask twice.
- It ends when it is answered or dismissed, when its connection is revoked or its agent stops, and after a day. Each of these also ends the call that waits, except the day, which the call counts itself. Answers are kept for a week.
- An agent gets a new token at every start, so its questions belong to the agent and not to the connection.
- The page shows the words as plain text and names who asks. The field for the answer says to leave out passwords, and so does the description of the tool.
- The notification carries the text, as the ones for questions of agents do today. It has no buttons for the choices.
- When an agent is interrupted or a client leaves, its question stays open and says that nobody waits now and that the answer is kept. Ending it would lose an answer that the agent can still ask for, and would end the question for every client that only has a short limit.
- Control characters and those that turn text around are taken out of questions, choices, notes and names when they come in. A choice is put on one line, so that the button reads as what is sent back.
- The audit log says who asked and whether it was answered or dismissed, and never the words.
- In an archived workspace a question shows and can't be answered.

## Findings

- A change is found by its ID, by the address and branch that a terminal names, or by what the agent was started for or the branch of its worktree. None or several is an error that says so. Changes from forks and closed ones are never matched by branch. The address is not repeated in an answer, because it can have a password in it.
- "Fixed, please check" is kept in the finding's own record, beside its decision. It moves with the finding through new commits, and a finding of a new review starts without one.
- Accepting a fix closes the finding with a decision of its own, `fixed`. It leaves the code and is not posted, but it is no dismissal: when a later review finds the same problem, the finding opens again, says "Found again after you accepted its fix" and keeps the note. Dismissed ones stay away, as before.
- A fix changes the lines it is on, so after one the same sentence about the same file is enough to be the same problem. The reviewer gets the accepted fixes as a list to check, and is asked to use the same sentence. If it uses other words, it is a new finding, and nothing is hidden.
- "Not fixed yet" keeps the note and puts the finding back on the list.
- A finding that was accepted for posting and is then said to be fixed is still posted, because only the user decides that. The review and the page that posts both say so.
- A finding that is closed, posted or being posted can't be marked. An agent with a change of its own can't mark findings of another change.
- The words of findings stay marked as untrusted. The answers of `ask_user` and `read_answer` are not, because they hold only the caller's own question and what the user said.

## Limits

- A Codex in a terminal could wait up to 5 minutes but gets 50 seconds, because the documented limit is lower than what was seen.
- Anything that has a token can ask with any words, so the page always says who asks.

Read for this: the MCP specification of 2026-07-28 (transports, progress), the types of the SDK 2.6, the MCP pages of Claude Code, Codex and Antigravity, and the configuration reference of Codex.
