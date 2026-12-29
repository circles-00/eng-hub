# 0024: Reading calendar feeds

A feed is a file from a server the user names, read by a hub that sits inside their private networks.

- `packages/calendar` reads feeds, only over HTTPS and only from the internet. It refuses local names and IP addresses, looks a name up once, refuses it if any address is private, Tailscale's or on a network of the hub, and connects to the address it checked. Each redirect goes through the same checks. TLS is verified for the real name.
- `rrule-temporal` 2.3.2 (MIT) expands repetitions, with `temporal-polyfill` 1.0.9 (MIT) because Bun has no `Temporal` yet. It follows RFC 5545 in local time and has limits for its own work, which `ical.js` and `rrule` lack: `ical.js` 2.2.1 never returned for a daily rule on 30 February. Versions are pinned.
- Windows names of time zones come from Unicode CLDR. An event in a zone nobody knows is left out and counted, since a wrong time is worse than none.
- Only events from a day back to four days ahead are kept, at most 500 for a calendar. The user is told when something was left out.
