import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { keyLength } from '@eng/db';

/** Reads the key that encrypts saved tokens, making one on the first start. */
export async function readOrCreateKey(file: string): Promise<{ key: Uint8Array; isNew: boolean }> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const isNew = await createKey(file);
  const { mode } = await stat(file);
  if ((mode & 0o077) !== 0) {
    throw new Error(`Other users can open ${file}. Run: chmod 600 ${file}`);
  }
  const key = Buffer.from((await readFile(file, 'utf8')).trim(), 'base64');
  if (key.length !== keyLength) throw new Error(`${file} does not hold a hub key`);
  return { key, isNew };
}

async function createKey(file: string): Promise<boolean> {
  try {
    await writeFile(file, `${randomBytes(keyLength).toString('base64')}\n`, {
      flag: 'wx',
      mode: 0o600,
    });
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
    throw error;
  }
}
