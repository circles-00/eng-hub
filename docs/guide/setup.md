# Setup

Install the hub on one computer that stays on. Pick one way: Docker Compose, or Bun directly.

| | Docker Compose | Without Docker |
| --- | --- | --- |
| Runs on | Linux | Linux or macOS |
| Needs | [Docker Engine](https://docs.docker.com/engine/install/) with Compose, and Git | Bun 1.3.14, Node 24, Git and OpenSSH |
| Work on the hub's own computer | Over SSH, as for any other machine | Directly |

You need about 2 GB of free disk space for either. If you want to use the hub from your phone or other computers, [install Tailscale](https://tailscale.com/download) on this computer first.

## With Docker Compose

1. Get the code. All commands below run in its folder.

   ```sh
   git clone <address of this repository> eng-system
   cd eng-system
   ```

2. If this computer has no Tailscale, remove the line with `tailscaled.sock` under `volumes` in `docker-compose.yml`. Docker would make a folder in its place.

3. Build and start it. The first build takes a few minutes.

   ```sh
   docker compose up -d --build
   ```

   If Docker says that permission is denied, put `sudo` before each `docker` command, or [allow your user](https://docs.docker.com/engine/install/linux-postinstall/).

4. Show the setup code.

   ```sh
   docker compose logs hub | grep setupCode
   ```

5. Go on with [First sign-in](#first-sign-in).

The hub starts again with the computer. It keeps everything in two folders beside `docker-compose.yml`:

- `data`: databases and backups
- `secrets`: the key for your saved tokens, and the SSH key that lets the hub into your machines. Keep it private, and [keep a copy](backups.md).

Both belong to `root`, because the hub runs as `root` inside its container.

Docker Desktop on macOS and Windows was not tried. Use the other way there on macOS.

## Without Docker

1. Install Git, OpenSSH, `curl` and `unzip` with your package manager, [Node 24](https://nodejs.org/en/download), and Bun:

   ```sh
   curl -fsSL https://bun.com/install | bash -s "bun-v1.3.14"
   ```

   Open a new terminal afterwards, so that `bun` is found.

2. Get the code, install and build. All commands below run in its folder.

   ```sh
   git clone <address of this repository> eng-system
   cd eng-system
   bun install --frozen-lockfile
   bun run build
   ```

3. Start it. The log shows `setupCode`.

   ```sh
   bun run start
   ```

4. Go on with [First sign-in](#first-sign-in). The hub runs until you press Ctrl+C.

It keeps its databases and backups in `data` in this folder. The keys are in `~/.config/eng-system`: `hub.key` for your saved tokens, and `machines.key`, the SSH key that lets the hub into your machines. Keep that folder private, and [keep a copy](backups.md).

### Start it with the computer (Linux with systemd)

Save this as `/etc/systemd/system/eng-system.service`, with your user name and the folder of the code:

```ini
[Unit]
Description=eng-system
After=network-online.target
Wants=network-online.target

[Service]
User=YOUR_USER
WorkingDirectory=/home/YOUR_USER/eng-system
ExecStart=/home/YOUR_USER/.bun/bin/bun apps/hub/src/main.ts
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Then stop the hub that you started by hand, and run:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now eng-system
journalctl -u eng-system | grep setupCode
```

## First sign-in

1. On the hub's computer, open <http://localhost:4400>. Use `localhost` and not `127.0.0.1`, because passkeys need a name.
2. Enter the setup code and choose a password. Until then, each start makes a new code, and only the last one works.
3. Create a workspace, such as one for each employer or client. Workspaces share nothing with each other except the rules and skills that you put under Shared.
4. Go on with [Phone and other devices](devices.md), or with [Daily use](daily-use.md).

Is the hub on a computer without a screen? Set up [Tailscale and HTTPS](devices.md) first, and open that address instead.

## Settings

Put settings in a file `.env` in the folder of the code, one on each line, such as `HUB_PORT=4500`. Docker Compose and Bun both read it. Then start the hub again: `docker compose up -d`, or `sudo systemctl restart eng-system`.

| Name | Default | What it is |
| --- | --- | --- |
| `HUB_PORT` | `4400` | The port |
| `HUB_ORIGIN` | none | The `https://` address that other devices use. See [Phone and other devices](devices.md) |
| `HUB_LOCAL_NETWORK` | `auto` | Where to look for machines without Tailscale. `off`, or networks such as `192.168.1.0/24` |
| `LOG_LEVEL` | `info` | `debug` adds every request |

`README.md` lists the others. Compose passes on only those above, `HUB_HOST`, `HUB_TLS_CERT` and `HUB_TLS_KEY`. A wrong value stops the hub at start, and the log names it.

## Update

Your data is changed to the new version at the first start, after a copy of each database was saved in `data/backups`.

```sh
git pull
docker compose up -d --build
```

Without Docker:

```sh
git pull
bun install --frozen-lockfile
bun run build
sudo systemctl restart eng-system
```
