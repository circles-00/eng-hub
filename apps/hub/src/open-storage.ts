import type { Clock } from '@eng/core';
import { holdData, openHubDatabase, openWorkspaceDatabases } from '@eng/db';
import type { Logger } from './logger';
import { readOrCreateKey } from './secret-key';

interface Options {
  dataFolder: string;
  keyFile: string;
  clock: Clock;
  logger: Logger;
}

/** Opens every database for this hub alone, which also brings each one up to date. */
export async function openStorage(options: Options) {
  const held = holdData(options.dataFolder);
  try {
    const { close, ...storage } = await openDatabases(options);
    return {
      ...storage,
      close() {
        close();
        held.release();
      },
    };
  } catch (error) {
    held.release();
    throw error;
  }
}

async function openDatabases({ dataFolder, keyFile, clock, logger }: Options) {
  const { key, isNew } = await readOrCreateKey(keyFile);
  const { close: closeHub, ...hub } = openHubDatabase({ dataFolder, clock });
  const contexts = openWorkspaceDatabases({ dataFolder, key, clock });

  const workspaces = hub.workspaces.list();
  if (isNew && workspaces.length > 0) {
    logger.warn({ keyFile }, 'made a new key: tokens saved with the old one must be replaced');
  }
  for (const { id } of workspaces) {
    try {
      contexts.open(id);
    } catch (error) {
      // The others still work, and the app shows this one as damaged.
      logger.error({ err: error, workspace: id }, 'could not open a workspace');
    }
  }

  return {
    ...hub,
    contexts,
    close() {
      contexts.close();
      closeHub();
    },
  };
}
