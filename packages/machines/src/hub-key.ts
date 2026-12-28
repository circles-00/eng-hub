import { chmod, mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

/** The key that lets the hub into machines, made on the first start. Returns its public half. */
export async function readOrCreateHubKey(file: string): Promise<string> {
  if (!(await Bun.file(file).exists())) {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    sshKeygen(['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', file]);
    await chmod(file, 0o600);
  }
  if (((await stat(file)).mode & 0o077) !== 0) {
    throw new Error(`Other users can open ${file}. Run: chmod 600 ${file}`);
  }
  // From the private half, so that a public file that was changed can't mislead.
  const [type, key] = sshKeygen(['-y', '-P', '', '-f', file]).trim().split(' ');
  if (!type || !key) throw new Error(`${file} does not hold a key`);
  return `${type} ${key}`;
}

/** Such as `SHA256:…`, as `ssh` itself shows it. */
export function fingerprintOf(hostKey: string): string {
  const blob = Buffer.from(hostKey.split(' ')[1] ?? '', 'base64');
  const digest = new Bun.CryptoHasher('sha256').update(blob).digest('base64');
  return `SHA256:${digest.replace(/=+$/, '')}`;
}

function sshKeygen(args: string[]): string {
  const { exitCode, stdout, stderr } = Bun.spawnSync(['ssh-keygen', ...args], { stdin: 'ignore' });
  if (exitCode !== 0) throw new Error(`ssh-keygen failed: ${stderr.toString().trim()}`);
  return stdout.toString();
}
