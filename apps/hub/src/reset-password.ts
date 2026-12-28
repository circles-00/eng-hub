import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { endSessions, newId } from '@eng/core';
import { openHubDatabase } from '@eng/db';
import { readConfig } from './config';
import { argon2Hasher } from './login/argon2-hasher';

// Run by hand on the hub's machine. Being able to is the proof that the hub is yours.

process.umask(0o077);

const removePasskeysFlag = '--remove-passkeys';
const flags = process.argv.slice(2);
if (flags.some((flag) => flag !== removePasskeysFlag)) {
  stop(`The only flag is ${removePasskeysFlag}.`);
}
const config = readConfig(process.env);
if (!config.ok) stop(`Wrong settings: ${config.problems.join(', ')}`);
const { dataFolder } = config.config;
if (!existsSync(join(dataFolder, 'hub.sqlite'))) {
  stop(`There is no hub in ${dataFolder}. Set HUB_DATA_DIR to the folder your hub uses.`);
}

const hub = openHubDatabase({ dataFolder, clock: { now: () => new Date() } });
if (hub.login.passwords.read() === undefined) {
  hub.close();
  stop('This hub has no password yet. Start it, and enter the setup code from its log.');
}
const password = `${newId()}-${newId()}`;
const hash = await argon2Hasher.hash(password);
const { passwords, sessions, passkeys } = hub.login;
const existing = hub.login.atomically(() => {
  passwords.replace(hash);
  endSessions(sessions);
  const found = passkeys.list();
  if (flags.length > 0) for (const { id } of found) passkeys.remove(id);
  return found;
});
hub.close();

process.stdout.write(`New password: ${password}

Every device is signed out. Sign in with this password, then choose your own under Sign-in.
${aboutPasskeys()}`);

function aboutPasskeys(): string {
  if (existing.length === 0) return '';
  const count = `${existing.length} ${existing.length === 1 ? 'passkey' : 'passkeys'}`;
  if (flags.length > 0) return `\nRemoved ${count}.\n`;
  const lines = existing.map(
    ({ name, host, createdAt }) => `- ${name}, for ${host}, added ${createdAt.slice(0, 10)}`,
  );
  return `
${count} can still sign in without the password:
${lines.join('\n')}
If you don't know all of them, run this again with ${removePasskeysFlag}.
`;
}

function stop(reason: string): never {
  process.stderr.write(`${reason}\n`);
  process.exit(1);
}
