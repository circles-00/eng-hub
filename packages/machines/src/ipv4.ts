export interface Range {
  first: number;
  last: number;
}

export const toNumber = (address: string): number =>
  address.split('.').reduce((total, part) => total * 256 + Number(part), 0);

const toAddress = (value: number): string =>
  [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');

/** The addresses in a network such as `192.168.1.0/24`, also when it is written with a host in it. */
export function toRange(network: string): Range {
  const [address = '', bits] = network.split('/');
  const size = 2 ** (32 - Number(bits));
  const first = Math.floor(toNumber(address) / size) * size;
  return { first, last: first + size - 1 };
}

export const isIn = ({ first, last }: Range, address: string): boolean => {
  const value = toNumber(address);
  return value >= first && value <= last;
};

/** Without the network's own address and the one that reaches everyone at once. */
export function hostsOf({ first, last }: Range): string[] {
  const isSmall = last - first < 2;
  const [start, end] = isSmall ? [first, last] : [first + 1, last - 1];
  return Array.from({ length: end - start + 1 }, (_, index) => toAddress(start + index));
}
