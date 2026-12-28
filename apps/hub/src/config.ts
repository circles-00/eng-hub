import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const defaultDataFolder = fileURLToPath(new URL('../../../data', import.meta.url));
const folder = z
  .string()
  .min(1, 'Expected a path')
  .transform((path) => resolve(path));

/** What the hub asks one by one in a search. */
const mostAddresses = 512;

const environmentSchema = z
  .object({
    HUB_HOST: z.union([z.ipv4(), z.ipv6(), z.literal('localhost')]).default('127.0.0.1'),
    HUB_PORT: z
      .string()
      .regex(/^\d+$/, 'Expected a port number')
      .transform(Number)
      .pipe(z.number().max(65535))
      .default(4400),
    HUB_ORIGIN: z
      .string()
      .refine(isHttpsOrigin, 'Expected an address such as https://hub.example.ts.net')
      .optional(),
    HUB_DATA_DIR: folder.default(defaultDataFolder),
    HUB_KEY_FILE: folder.default(join(homedir(), '.config/eng-system/hub.key')),
    HUB_TAILSCALE: z.string().min(1, 'Expected a program').default('tailscale'),
    HUB_LOCAL_NETWORK: z
      .union([
        z.enum(['auto', 'off']),
        z
          .string()
          .transform((list) => list.split(','))
          .pipe(z.array(z.cidrv4('Expected auto, off, or networks such as 192.168.1.0/24')))
          .refine(
            (networks) =>
              networks.reduce(
                (total, network) => total + 2 ** (32 - Number(network.split('/')[1])),
                0,
              ) <= mostAddresses,
            `Too large to search. Name networks with at most ${mostAddresses} addresses together, such as 192.168.1.0/24`,
          ),
      ])
      .default('auto'),
    HUB_SSH_PORT: z
      .string()
      .regex(/^[1-9]\d*$/, 'Expected a port number')
      .transform(Number)
      .pipe(z.number().max(65535))
      .default(22),
    HUB_IN_CONTAINER: z
      .enum(['yes', 'no'])
      .default('no')
      .transform((answer) => answer === 'yes'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .refine(({ HUB_DATA_DIR, HUB_KEY_FILE }) => isOutside(HUB_DATA_DIR, HUB_KEY_FILE), {
    path: ['HUB_KEY_FILE'],
    message: 'Must be outside HUB_DATA_DIR, so that a copy of the data does not include the key',
  });

export interface Config {
  host: string;
  port: number;
  /** Where browsers reach the hub, when that is not directly on this computer. */
  publicOrigin: string | undefined;
  dataFolder: string;
  keyFile: string;
  /** The program that knows the user's Tailscale network. */
  tailscale: string;
  /** Where to look for devices without Tailscale. `auto` is wherever its network cards are. */
  localNetworks: 'auto' | 'off' | string[];
  /** Where SSH listens on every machine. */
  sshPort: number;
  /** Then commands for the computer it runs on go over SSH, as for any other. */
  inContainer: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; problems: string[] };

export function readConfig(environment: Record<string, string | undefined>): ConfigResult {
  const parsed = environmentSchema.safeParse(environment);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    };
  }
  const { data } = parsed;
  return {
    ok: true,
    config: {
      host: data.HUB_HOST,
      port: data.HUB_PORT,
      publicOrigin: data.HUB_ORIGIN,
      dataFolder: data.HUB_DATA_DIR,
      keyFile: data.HUB_KEY_FILE,
      tailscale: data.HUB_TAILSCALE,
      localNetworks: data.HUB_LOCAL_NETWORK,
      sshPort: data.HUB_SSH_PORT,
      inContainer: data.HUB_IN_CONTAINER,
      logLevel: data.LOG_LEVEL,
    },
  };
}

function isHttpsOrigin(text: string): boolean {
  return URL.canParse(text) && text.startsWith('https://') && new URL(text).origin === text;
}

function isOutside(parent: string, path: string): boolean {
  return relative(parent, path).split('/')[0] === '..';
}
