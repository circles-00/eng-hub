# Phone and other devices

The hub is reached only from its own computer until you do this. Tailscale then makes it reachable from your own devices, with HTTPS, and from nowhere else.

## Tailscale and HTTPS

1. [Install Tailscale](https://tailscale.com/download) on the hub's computer and on each device, and sign in to the same account.
2. Open the [DNS page](https://login.tailscale.com/admin/dns) of Tailscale's admin console. Turn on MagicDNS if it is off. Under HTTPS Certificates, select Enable HTTPS.

   The names of your computers and of your Tailscale network then get into a public list of certificates. Rename a computer first if its name says too much.

3. On the hub's computer, pass HTTPS on to the hub:

   ```sh
   sudo tailscale serve --bg 4400
   ```

   It prints the address, such as `https://hub.example.ts.net`. Tailscale gets the certificate and renews it. This stays on after a restart.

4. Tell the hub its address. Put this in `.env` in the folder of the code, without a `/` at the end:

   ```sh
   HUB_ORIGIN=https://hub.example.ts.net
   ```

5. Start the hub again: `docker compose up -d`, or `sudo systemctl restart eng-system`.
6. Open the address on another device with Tailscale on. The first time can take a few seconds, while the certificate is made.

Never use `tailscale funnel` for the hub. It would open it to the whole internet.

To see what is passed on, run `tailscale serve status`. To stop it, run `sudo tailscale serve --https=443 off`.

## Install it as an app

Open the hub's `https://` address on the device, then:

- **iPhone and iPad**: in Safari, tap Share, then Add to Home Screen.
- **Android**: in Chrome, tap the three dots, then Install and create shortcut, then Install.
- **Computer**: in Chrome or Edge, use the install button in the address bar.

Tailscale has to be on whenever you use it.

## Passkeys

Sign in with your password once. Under Sign-in, add a passkey, so that a fingerprint or face is enough from then on. A passkey works for one address only: one made at `localhost` doesn't work at the `https://` address.

Sign-in also lists every device that is signed in. Sign out the ones you lost or no longer use.

## Notifications

<!-- After the new settings pages are merged: check these names and where they are. -->

Under Settings, Notifications, switch them on for the workspace. Then select Enable push on this device, on each device that should get them. On an iPhone or iPad this needs iOS 16.4 or later, and works only in the app on the Home Screen. They come when an agent needs you, finishes or fails, and when an AI review is ready.
