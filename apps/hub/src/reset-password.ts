import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { endSessions, newId } from '@eng/core';
import { openHubDatabase } from '@eng/db';
import { readConfig } from './config';
import { argon2Hasher } from './login/argon2-hasher';

// Run by hand on the hub's machine. Being able to is the proof that the hub is yours.

process.umask(0o077);

const config = readConfig(process.env);
if (!config.ok) stop(`Wrong settings: ${config.problems.join(', ')}`);
const { dataFolder } = config.config;
if (!existsSync(join(dataFolder, 'hub.sqlite'))) {
  stop(`There is no hub in ${dataFolder}. Set HUB_DATA_DIR to the folder your hub uses.`);
}

const hub = openHubDatabase({ dataFolder, clock: { now: () => new Date() } });
if (hub.passwords.read() === undefined) {
  hub.close();
  stop('This hub has no password yet. Start it, and enter the setup code from its log.');
}
const password = `${newId()}-${newId()}`;
hub.passwords.replace(await argon2Hasher.hash(password));
endSessions(hub.sessions);
hub.close();

process.stdout.write(`New password: ${password}

Every device is signed out. Sign in with this password, then choose your own under Sign-in.
`);

function stop(reason: string): never {
  process.stderr.write(`${reason}\n`);
  process.exit(1);
}
