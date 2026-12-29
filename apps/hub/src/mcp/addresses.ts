import { mcpPath } from '@eng/contracts';
import { type Config, isLoopback } from '../config';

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
  // A certificate is for the public name, not for an address on this computer.
  const here = (tls && publicOrigin) || listening;
  const elsewhere = publicOrigin ?? (isLoopback(host) ? null : listening);
  return { here: here + mcpPath, elsewhere: elsewhere && elsewhere + mcpPath };
}
