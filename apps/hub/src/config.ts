import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const defaultDataFolder = fileURLToPath(new URL('../../../data', import.meta.url));
const folder = z
  .string()
  .min(1, 'Expected a path')
  .transform((path) => resolve(path));

/** Listens on all networks of this computer. Only `bun dev` may, as the traffic is not encrypted. */
export const everyNetwork = '0.0.0.0';

/** What the hub asks one by one in a search. */
const mostAddresses = 512;

const optionalEnv = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const environmentSchema = z
  .object({
    HUB_HOST: z
      .union([z.ipv4(), z.ipv6(), z.literal('localhost')])
      .refine(
        (host) => host === everyNetwork || isLoopbackOrTailscale(host),
        'Must be loopback (127.0.0.1, ::1, localhost) or a Tailscale address (100.64.0.0/10, fd7a:115c:a1e0::/48)',
      )
      .default('127.0.0.1'),
    HUB_PORT: z
      .string()
      .regex(/^\d+$/, 'Expected a port number')
      .transform(Number)
      .pipe(z.number().max(65535))
      .default(4400),
    HUB_ORIGIN: optionalEnv(
      z.string().refine(isHttpsOrigin, 'Expected an address such as https://hub.example.ts.net'),
    ),
    HUB_TLS_CERT: optionalEnv(folder),
    HUB_TLS_KEY: optionalEnv(folder),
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
    HUB_DEVELOPMENT: z.enum(['yes', 'no']).default('no'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .refine(
    ({ HUB_HOST, HUB_DEVELOPMENT }) => HUB_HOST !== everyNetwork || HUB_DEVELOPMENT === 'yes',
    {
      path: ['HUB_HOST'],
      message: `${everyNetwork} is only for development. Use loopback or a Tailscale address`,
    },
  )
  .refine(({ HUB_DATA_DIR, HUB_KEY_FILE }) => isOutside(HUB_DATA_DIR, HUB_KEY_FILE), {
    path: ['HUB_KEY_FILE'],
    message: 'Must be outside HUB_DATA_DIR, so that a copy of the data does not include the key',
  })
  .refine(
    ({ HUB_TLS_CERT, HUB_TLS_KEY }) => (HUB_TLS_CERT === undefined) === (HUB_TLS_KEY === undefined),
    {
      path: ['HUB_TLS_CERT'],
      message: 'Set both HUB_TLS_CERT and HUB_TLS_KEY together, or neither',
    },
  );

export interface TlsConfig {
  cert: string;
  key: string;
}

export interface Config {
  host: string;
  port: number;
  /** Where browsers reach the hub, when that is not directly on this computer. */
  publicOrigin: string | undefined;
  /** Certificate and private key paths for serving HTTPS directly. */
  tls: TlsConfig | undefined;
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
      tls:
        data.HUB_TLS_CERT && data.HUB_TLS_KEY
          ? { cert: data.HUB_TLS_CERT, key: data.HUB_TLS_KEY }
          : undefined,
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

export function isLoopback(host: string): boolean {
  return host.toLowerCase() === 'localhost' || host === '::1' || /^127(\.\d+){3}$/.test(host);
}

export function isLoopbackOrTailscale(host: string): boolean {
  if (isLoopback(host)) return true;
  const lower = host.toLowerCase();
  if (lower.startsWith('fd7a:115c:a1e0:')) return true;
  const parts = lower.split('.');
  if (parts.length === 4 && parts.every((part) => /^\d+$/.test(part))) {
    const first = Number(parts[0]);
    const second = Number(parts[1]);
    if (first === 100 && second >= 64 && second <= 127) return true;
  }
  return false;
}

function isOutside(parent: string, path: string): boolean {
  return relative(parent, path).split('/')[0] === '..';
}
