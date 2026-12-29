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

- **Today** shows what needs you: agents that wait, follow-ups that are due, and blockers.
- **Reviews** lists the changes that wait for you, and those of your projects. Open one to read it, comment on lines, and run an AI review. Its findings are suggestions until you accept them. Nothing is posted before you have seen all of it and confirmed.
- **Agents**: start one for a ticket, for a change, or with a prompt. It works in a folder of its own on the machine you choose. Answer its questions, read what it changed, and comment on it as on any other change. It goes on when you close the browser.
- **Tickets** lists your Jira tickets. From a ticket you can start a timer, log time, note a blocker, and start an agent.
- **Time** has what you tracked, by day and week. It stays in the hub.
- **Audit log** has everything the hub did on a machine or on GitHub, GitLab or Jira.

Press ⌘K, or Ctrl+K, to add a blocker, a risk, or something you wait on, from any page.

Nothing is written to GitHub, GitLab or Jira, deleted or stopped without asking you first.

## Settings

<!-- After the new settings pages are merged: describe the pages for reviews, agents and integrations here. -->

Under Settings you choose the tool and model for AI reviews, notifications, which terminals are connected, and export or archive the workspace. Settings of one workspace don't change another.
