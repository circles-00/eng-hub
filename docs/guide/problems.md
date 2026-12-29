# When something fails

Each part of the hub says itself what is wrong with it, and offers to try again. Start there. For more, read the log:

- With Docker Compose: `docker compose logs --tail 100 hub`
- Without Docker: `journalctl -u eng-system -n 100`, or the terminal where it runs

| What you see | What to do |
| --- | --- |
| The browser can't open the hub | Is it running? `docker compose ps`, or `systemctl status eng-system`. From another device, check that Tailscale is on there and on the hub's computer, and run `tailscale serve status` on the hub's computer |
| The hub stops right after it starts | The log says why. `invalid configuration` names the setting. `could not listen` means that the port is taken: set another `HUB_PORT`, and the same one in `tailscale serve` |
| "This request did not come from the hub" | `HUB_ORIGIN` has to be exactly the address in the browser, with `https://` and without a `/` at the end. Then start the hub again |
| The setup code is wrong | Use the one from the last start |
| A passkey is not offered | It works only at the address where you made it. Sign in with the password, and add one for this address |
| A connection fails | Under Connections, select Check. If the token ran out, select Replace token |
| A calendar shows "Sync failed" | Under Settings, Integrations, the reason is below it. If the address changed or the workspace was imported, select Edit and enter the address again |
| A machine is offline | Is it on, and is its SSH server running? Try again on its page. After `tailscaled` was restarted, a hub in Docker has to be restarted too: `docker compose restart` |
| The fingerprint of a machine changed | Expected only if you installed its system anew. Otherwise don't go on, as something else may answer in its place |
| A coding tool is missing or signed out | The page of the machine shows it. Install it or sign in there, as the same user, then look again |
| "Another program is using the hub's data" | Close what has the database open, such as a database browser or a backup program |
| "The disk of the hub's computer is full" | What you did last was not saved. Make room on that computer, then do it again |
| "The daily backup failed", or it is without a workspace | [Backups](backups.md) are tried again every hour. For a workspace that can't be read, [put back its last copy](backups.md#one-workspace) |
| The log says "A hub is running with the data" | Another hub uses the same `data` folder. Stop one of them. Nothing has to be deleted after a crash |
| A workspace is shown as damaged | The others still work. [Put back its last copy](backups.md#one-workspace) |
| Saved tokens can't be read | The key is missing or another one. Put back `hub.key` from your copy, or replace each token under Connections |

## Lost password

On the hub's computer, in the folder of the code, while the hub runs or not:

```sh
docker compose run --rm hub bun run reset-password
```

Without Docker: `bun run reset-password`.

It prints a new password and signs every device out. Passkeys still work, and it lists them. If you don't know all of them, add `--remove-passkeys` at the end. Then sign in, and choose your own password under Sign-in.

## A lost device or a token that got out

1. Under Sign-in, sign the device out, and remove its passkey.
2. Under Settings, revoke terminals that were connected on it.
3. If it was a machine, remove it under Machines, and make new tokens for GitHub, GitLab and Jira.
4. If the hub's own computer is lost, delete the tokens at GitHub, GitLab and Jira, and remove the line that ends in `eng-system-hub` from `~/.ssh/authorized_keys` on each machine.
