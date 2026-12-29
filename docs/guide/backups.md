# Backups and moving

Two things matter, and they are apart on purpose:

| | With Docker Compose | Without Docker |
| --- | --- | --- |
| Your data | `data` | `data` |
| The keys | `secrets` | `~/.config/eng-system` |

Backups don't have the keys. Without `hub.key` you have to enter each token for GitHub, GitLab and Jira again. Without `machines.key` you have to run the setup command on each machine again. Whoever has the keys and the data can use your accounts and machines, so keep the copy of the keys somewhere else, such as in your password manager.

## Back up

The hub makes a backup each day in `data/backups`, and keeps those of the last 14 days. If one fails, it tries again every hour, and Today and Workspaces say so. They are on the same disk as the hub, so copy the folder to another place too.

To make one now, while the hub runs:

```sh
docker compose exec hub bun run backup
```

Without Docker: `bun run backup`.

If a workspace can't be read, the backup has all the others, names the one that is missing, and ends with an error code. Earlier backups of that workspace are then kept for as long as it can't be read.

Files that agents changed on your machines are not in it. They are in Git, or on that machine.

## Restore

This replaces the data of the hub with that of the backup. What came after it is lost, so make a backup first if the hub still works.

With Docker Compose:

```sh
docker compose stop
docker compose run --rm hub bun run restore
docker compose run --rm hub bun run restore /srv/eng-system/data/backups/<name>
docker compose up -d
```

Without Docker:

```sh
sudo systemctl stop eng-system
bun run restore
bun run restore data/backups/<name>
sudo systemctl start eng-system
```

The first `restore`, without a name, lists the backups and changes nothing. It ends with an error code, which is fine. A backup that is damaged is refused before anything is replaced, and so is restoring while the hub runs.

Your password and passkeys are then those from the time of the backup.

### One workspace

If only one workspace is damaged, the others need not go back in time. The app names its folder, such as `workspaces/abc123`. Stop the hub, move that folder out of the way, and copy it from the newest backup that has it:

```sh
sudo mv data/workspaces/<folder> data/<folder>-damaged
sudo cp -a data/backups/<name>/workspaces/<folder> data/workspaces/
```

Without Docker, leave out `sudo`. Then start the hub again. When the workspace opens and has what you expect, delete `data/<folder>-damaged`.

## Move to another computer

1. On the new computer, follow [Setup](setup.md) up to the point where you would start the hub, and don't start it. With Docker, run `docker compose build` instead.
2. Stop the hub on the old computer, and keep it stopped: `docker compose down`, or `sudo systemctl disable --now eng-system`. Two hubs with the same data would both work on your machines.
3. On the old computer, in the folder of the code, pack the data, the keys and your settings:

   ```sh
   sudo tar -czpf hub.tar.gz data secrets
   ```

   Without Docker:

   ```sh
   tar -czpf hub.tar.gz data -C ~/.config eng-system
   ```

   Add `.env` after `data` if you have one.

4. Copy `hub.tar.gz` to the folder of the code on the new computer, for example with `scp`, and unpack it there:

   ```sh
   sudo tar -xzpf hub.tar.gz
   ```

   Without Docker:

   ```sh
   tar -xzpf hub.tar.gz
   mkdir -p ~/.config
   mv eng-system ~/.config/
   ```

5. Start the hub, and sign in with the same password.
6. Set up [Tailscale and HTTPS](devices.md) there. The address has another name now, so change `HUB_ORIGIN`, add your passkeys again, install the app again, and [connect terminals](terminals.md) again.
7. When everything works, delete `hub.tar.gz` on both computers. It has your keys.

The old computer was "this computer" for the hub. If agents should still work there, add it as a machine.

## Move one workspace

Under Settings, Export workspace saves one workspace as a file, without tokens and without the addresses of calendars. On another hub, select Import workspace under Workspaces. A file that is damaged or was changed by hand in a wrong way is refused as a whole. Afterwards enter the token of each connection and the address of each calendar, and connect terminals again.
