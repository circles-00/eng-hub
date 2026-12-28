import pino from 'pino';
import type { Config } from './config';

export type Logger = pino.Logger;

export function createLogger(level: Config['logLevel']): Logger {
  return pino({
    level,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  });
}
