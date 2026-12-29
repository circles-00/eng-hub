import { networkInterfaces } from 'node:os';
import { mcpPath } from '@eng/contracts';
import { type Config, everyNetwork, isLoopback, isLoopbackOrTailscale } from '../config';

export interface McpAddresses {
  /** For what runs on the hub's own computer. */
  here: string;
  /** For other machines. Null when the hub listens on this computer only. */
  elsewhere: string | null;
}

/** `listening` is where the hub's own server is, which can have any port. */
export function mcpAddresses(
  { host, publicOrigin, tls }: Pick<Config, 'host' | 'publicOrigin' | 'tls'>,
  listening: string,
): McpAddresses {
  if (host === everyNetwork) {
    const at = (name: string) => `http://${name}:${new URL(listening).port}${mcpPath}`;
    const tailscale = tailscaleAddress();
    return { here: at('127.0.0.1'), elsewhere: tailscale ? at(tailscale) : null };
  }
  // A certificate is for the public name, not for an address on this computer.
  const here = (tls && publicOrigin) || listening;
  const elsewhere = publicOrigin ?? (isLoopback(host) ? null : listening);
  return { here: here + mcpPath, elsewhere: elsewhere && elsewhere + mcpPath };
}

/** The one network where a token is encrypted on its way without HTTPS. */
function tailscaleAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flatMap((cards) => cards ?? [])
    .find(({ family, internal, address }) => {
      return family === 'IPv4' && !internal && isLoopbackOrTailscale(address);
    })?.address;
}
