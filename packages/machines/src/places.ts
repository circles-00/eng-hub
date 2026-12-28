import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';

const placeSchema = z.object({
  /** Its name on Tailscale. */
  tailscale: z.string().optional(),
  /** Its name on the local network, such as `laptop.local`. */
  name: z.string().optional(),
  /** Its last address on the local network. */
  address: z.ipv4().optional(),
});

type Place = z.infer<typeof placeSchema>;

/**
 * Where the device with a host key was last seen. These are only hints: whoever uses one must see
 * the same key there first. What belongs to pinned keys is also kept in a file, so that a restart
 * without Tailscale still finds them.
 */
export async function openPlaces(file: string) {
  const places = new Map<string, Place>(Object.entries(await load(file)));
  const pinned = new Set(places.keys());
  let writing = Promise.resolve();

  function save(): void {
    const text = JSON.stringify(Object.fromEntries([...places].filter(([key]) => pinned.has(key))));
    const write = async () => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(`${file}.new`, text, { mode: 0o600 });
      await rename(`${file}.new`, file);
    };
    // Without the file, a search finds everything again after a restart.
    writing = writing.then(write).catch(() => {});
  }

  return {
    of: (hostKey: string): Place => places.get(hostKey) ?? {},
    keyOf: (tailscale: string): string | undefined =>
      [...places].find(([, place]) => place.tailscale === tailscale)?.[0],
    remember(hostKey: string, more: Place, isPinned = false): void {
      const before = places.get(hostKey);
      const after = { ...before, ...more };
      const isKnown = JSON.stringify(before) === JSON.stringify(after);
      if (isKnown && (!isPinned || pinned.has(hostKey))) return;
      for (const [key, place] of places) {
        if (more.tailscale && key !== hostKey && place.tailscale === more.tailscale) {
          places.set(key, { ...place, tailscale: undefined });
        }
      }
      places.set(hostKey, after);
      if (isPinned) pinned.add(hostKey);
      if (pinned.has(hostKey)) save();
    },
  };
}

export type Places = Awaited<ReturnType<typeof openPlaces>>;

async function load(file: string): Promise<Record<string, Place>> {
  const text = await readFile(file, 'utf8').catch((error) => {
    if (error?.code === 'ENOENT') return '{}';
    throw error;
  });
  try {
    return z.record(z.string(), placeSchema).parse(JSON.parse(text));
  } catch {
    // Everything in it can be found again.
    return {};
  }
}
