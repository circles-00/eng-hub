# Daily use

## Once for each workspace

1. **Connections**: add GitHub, GitLab and Jira. How to get a token, and which permissions it needs, is shown while you add one. Tokens are saved encrypted.
2. **Projects**: add the repositories that you work on. Enter the Jira project keys, such as `WEB`, so that changes and tickets find each other.
3. **Machines**: add each computer that agents and AI reviews should work on.
   1. Select Add machine, and run the command that it shows on that computer. The command lets the hub sign in there as you, and lists what is still missing, such as SSH or Git.
   2. Choose the computer from the list, or enter its address.
   3. Compare the fingerprint with the one that the command printed, and add it.

   The hub's own computer is in the list too. In Docker it needs the command like any other.

4. **Coding tools**: install Claude Code, Codex or Antigravity on the machine and sign in there. The page of the machine shows what is ready.
5. **Rules and skills**: write what agents and reviews should follow. Change it for one project under that project.

Workspaces on one machine have separate folders, but run as the same user. An agent of one could read the files of another. Use separate machines or users where that matters.

## Each day

- **Today** shows what needs you: agents that wait, follow-ups that are due, blockers, and your own changes with unresolved comments, conflicts or failed checks. Under it are the meetings of the day, your tickets in progress, and the changes that wait for your review.
- **Reviews** lists the changes that wait for you, and those of your projects. Open one to read it, comment on lines, and run an AI review. Its findings are suggestions until you accept them. Nothing is posted before you have seen all of it and confirmed.
- **Agents**: start one for a ticket, for a change, or with a prompt. It works in a folder of its own on the machine you choose. Answer its questions, read what it changed, and comment on it as on any other change. It goes on when you close the browser.
- **Tickets** lists your Jira tickets. From a ticket you can start a timer, log time, note a blocker, and start an agent.
- **Time** has what you tracked, by day and week. It stays in the hub.
- **Audit log** has everything the hub did on a machine or on GitHub, GitLab or Jira.

Press ⌘K, or Ctrl+K, to add a blocker, a risk, or something you wait on, from any page.

The hub writes nothing to GitHub, GitLab or Jira, and deletes or stops nothing, without asking you first. An agent works with the Git access that its machine has. What it is told about pushing is [your choice](#agent-defaults).

## Comments on your changes

**Mine**, under Reviews, shows on each of your open changes how many comments are unresolved, and can list only those. A comment is unresolved while nothing answered it: the thread is not resolved, somebody else has the last word in it, and you wrote no commit since. Merges and commits that only fix conflicts don't count as an answer, and neither does a rebase.

- Open the change to see them first, each with its place in the code. **Mark as handled** puts one away that needs no code. Only you see that, and a newer comment opens it again.
- **Fix with AI** gives one comment, or those you choose, to an agent that works on the branch of the change itself: in the folder that has it, or in a new worktree. If an agent is on that branch already, it gets the comments. Nothing starts where work could be lost, and the dialog says why.
- It commits and doesn't push, unless you choose otherwise in the dialog. The page of the change then shows what it did and the command that pushes it. The comments count as answered once you press Refresh after that.

## Settings

Settings of one workspace don't change another. On a computer the pages are under Settings in the sidebar, and on a phone or tablet in the strip at the top.

| Page | What you choose there |
| --- | --- |
| General | Name and colour, [notifications](devices.md#notifications), [connected terminals](terminals.md), export and archive |
| Agent defaults | How agents start |
| AI reviews | The tool that reviews, and the model and effort of each tool |
| Tool usage | How often the limits of your coding tools are read |
| Integrations | Calendars. GitHub, GitLab and Jira are under Connections |

What you choose under Agent defaults and AI reviews is filled in when you start one. You can still change it there, for that one only.

### Agent defaults

An agent starts in a directory, or in a project with a worktree of its own. In the mode Work it implements, and in Analyse & plan it only explains and plans. The model, and what the agent may do without asking, are set for each tool.

For agents that you start from a ticket, you also choose what happens with the code in Work mode:

| Choice | What the agent is told |
| --- | --- |
| Commit locally without opening a PR | Commit, and don't push. This is the default |
| Commit locally, ask before opening a PR | Commit, and ask you before it pushes or opens a pull or merge request |
| Commit, push and open a PR automatically | Commit, push and open a pull or merge request without asking you |

**These are instructions to the agent, and not a block.** The hub adds them to the prompt, and the start dialog shows them. A tool that may run commands can still push if it doesn't follow them. If it must not be able to, give the machine no write access to the repository, or let the tool ask before each command.

Other agents only commit, unless you choose otherwise when you start one. A workspace that you import starts with commit only, whatever it was before.

### Calendars

Under Integrations, select Connect calendar and paste its iCalendar (`.ics`) address. The dialog says where to find it in Outlook, Google and Apple. Meetings and their join links then show on Today, and the hub reads the address again every 15, 30 or 60 minutes. It never changes the calendar.

- Whoever has the address can read the calendar, so it is saved encrypted and never shown again. To use another one, select Edit.
- The address has to be on the internet and use HTTPS. The hub refuses one on your own network.
- After you import a workspace, select Edit at each calendar and enter its address again.

### Tool usage

Shows for each machine which coding tools it has, and how much of their limits is used, as far as the tools say so. Claude Code doesn't: enter `/usage` in a session. Select Refresh usage to look now.
