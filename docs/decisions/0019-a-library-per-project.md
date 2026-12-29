# 0019: Rules, skills and agent profiles per project

Date: 2026-12-29. Status: built in S10.

**Question.** A project follows its workspace and changes some items. What happens to its version when the workspace renames or deletes the item, and how do two projects on one machine get different libraries at the same time?

**Decision.** Only differences are stored: an item of the project's own, or a mark that an item is switched off. They meet the workspace's items by kind and name, as the workspace's meet the shared ones. `itemsInUse` computes the result, and reviews, follow-ups and agents all use it.

## When the workspace's item changes

- **Changed:** the project keeps its own version. Without one, it follows.
- **Deleted:** the project's version stays, with its text, and stays in use. Its page says that the workspace no longer has it.
- **Renamed:** this is deleting one and adding another. The project keeps its version under the old name and also gets the new item, which it can switch off. The hub doesn't guess that the two belong together.
- **A switched-off item is deleted:** the mark stays until the user drops it, so an item of that name which comes back is still off.
- Something that a project has its own version of can't be switched off. That would hide the text, so the user goes back or deletes it first.
- Removing the project from the workspace deletes its differences, and the dialog says so.

## On a machine

- Each project has its own folder, `~/.local/share/eng-system/<workspace>/library-<project>`. The workspace's stays `library`, for agents without a project.
- An agent keeps the folder it started with. Sending another project's library never touches it. Sending the same project's swaps the folder as before, so a running agent of that project can read the new files.
- The hub remembers what it sent for each project. A review always sends first; an agent or a follow-up does when its copy is out of date.
- Files of removed projects stay on the machine. They are never read again.

## Considered

- **One folder, swapped before each start:** a running agent of another project would lose its rules.
- **A folder per version:** also safe for agents of the same project, but needs cleaning up that knows what still runs. Can be added behind `libraryFolder`.
- **Linking by the item's id:** survives no rename either, because items can't be renamed in place, and breaks on export and import.
