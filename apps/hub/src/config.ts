import { z } from 'zod';

const environmentSchema = z.object({
  HUB_HOST: z.union([z.ipv4(), z.ipv6(), z.literal('localhost')]).default('127.0.0.1'),
  HUB_PORT: z
    .string()
    .regex(/^\d+$/, 'Expected a port number')
    .transform(Number)
    .pipe(z.number().max(65535))
    .default(4400),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export interface Config {
  host: string;
  port: number;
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
  const { HUB_HOST, HUB_PORT, LOG_LEVEL } = parsed.data;
  return { ok: true, config: { host: HUB_HOST, port: HUB_PORT, logLevel: LOG_LEVEL } };
}
