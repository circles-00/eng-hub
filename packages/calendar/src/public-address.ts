import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

/** Private and special ranges (IANA special-purpose registries). */
const special = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  // Carrier-grade NAT, which Tailscale uses.
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  // Multicast, reserved and broadcast.
  ['224.0.0.0', 3],
] as const) {
  special.addSubnet(network, prefix, 'ipv4');
}
// Inside the global range, but they carry an IPv4 address or lead nowhere.
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  special.addSubnet(network, prefix, 'ipv6');
}

/** Local, Tailscale's own and IPv4-mapped IPv6 addresses are all outside this range. */
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

/** Whether an address is on the internet, and not on a network this computer is part of. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  const family = version === 4 ? 'ipv4' : 'ipv6';
  if (family === 'ipv6' && !globalIpv6.check(address, family)) return false;
  return !special.check(address, family) && !ownNetworks().check(address, family);
}

function ownNetworks(): BlockList {
  const own = new BlockList();
  for (const { cidr, family } of Object.values(networkInterfaces()).flatMap((one) => one ?? [])) {
    const [network, prefix] = cidr?.split('/') ?? [];
    if (network && prefix) {
      own.addSubnet(network, Number(prefix), family === 'IPv4' ? 'ipv4' : 'ipv6');
    }
  }
  return own;
}
