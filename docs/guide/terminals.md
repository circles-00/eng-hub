# Terminals

Claude Code, Codex and Antigravity can use a workspace from your own terminal. They can read its tickets, changes, agents, rules and skills, and write blockers, time and other things that stay in the hub. They can't write to Jira, GitHub or GitLab, and can't start an agent.

Agents that the hub starts with Claude Code or Codex are connected by themselves.

## Connect one

<!-- After the new settings pages are merged: check where this is. -->

1. Open Settings in the workspace. Under Terminals, select Connect a terminal, and give it a name, such as Laptop.
2. Select Make a token, and choose your tool. Copy the command and run it in your terminal. The token is shown only once.
3. For Codex, put the line that starts with `export` in the startup file of your shell too, such as `~/.zshrc`.
4. Start the tool, and check:

   | Tool | Command |
   | --- | --- |
   | Claude Code | `claude mcp list` |
   | Codex | `codex mcp list` |
   | Antigravity | `agy mcp list` |

5. Ask it something, such as "What needs me today?"

Connect each workspace on its own. A token opens one, and no other.

On another computer than the hub's, set up [Tailscale and HTTPS](devices.md) first. Without `HUB_ORIGIN` the command has an address that works only on the hub's own computer.

## Disconnect one

Revoke it at the same place. It stops working at once. Then remove it from the tool, with the name from the command: `claude mcp remove <name>`, `codex mcp remove <name>` or `agy mcp remove <name>`.

The token is in the settings of the tool and in the history of your shell. If someone else could have seen it, revoke it and connect again.
