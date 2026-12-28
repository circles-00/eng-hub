import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Command, MachineExecutor } from '@eng/core';

/** This computer with another home folder, for tests. */
export function createLocalExecutor(home: string): MachineExecutor {
  const resolveFolder = (folder: string | undefined) => {
    if (!folder || folder === '.') return home;
    return folder.startsWith('/') ? folder : join(home, folder);
  };
  const envOf = (command: Command): Record<string, string> => ({
    PATH: process.env.PATH ?? '',
    HOME: home,
    ...command.env,
  });

  return {
    async run(_machine, command) {
      const proc = Bun.spawn([command.program, ...(command.args ?? [])], {
        cwd: resolveFolder(command.folder),
        env: envOf(command),
        stdin: command.input ? new Response(command.input) : 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [exitCode, stdoutBuf, stderrText] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).arrayBuffer(),
        new Response(proc.stderr).text(),
      ]);
      return {
        ok: true,
        value: {
          exitCode,
          output: new Uint8Array(stdoutBuf),
          errors: stderrText,
        },
      };
    },
    async stream(_machine, command) {
      const proc = Bun.spawn([command.program, ...(command.args ?? [])], {
        cwd: resolveFolder(command.folder),
        env: envOf(command),
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
        detached: true,
      });
      return {
        ok: true,
        value: {
          output: proc.stdout,
          async write(input) {
            proc.stdin.write(input);
            await proc.stdin.flush();
          },
          endInput() {
            void proc.stdin.end();
          },
          ended: Promise.all([proc.exited, new Response(proc.stderr).text()]).then(
            ([exitCode, errors]) => ({ ok: true, value: { exitCode, errors } }),
          ),
          stop() {
            process.kill(-proc.pid, 'SIGKILL');
          },
        },
      };
    },
    async writeFolder(_machine, place, files) {
      const folder = join(home, '.local/share/eng-system', place);
      await rm(folder, { recursive: true, force: true });
      for (const { path, content } of files) await Bun.write(join(folder, path), content);
      return { ok: true, value: undefined };
    },
    readFolder: async () => ({ ok: true, value: { files: [], leftOut: 0 } }),
    forwardSocket: async () => ({ ok: false, problem: 'failed' }),
    disconnect() {},
  };
}

export function git(cwd: string, args: string[], home: string): string {
  const result = Bun.spawnSync(['git', ...args], {
    cwd,
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      GIT_AUTHOR_NAME: 'Sam',
      GIT_AUTHOR_EMAIL: 'sam@example.com',
      GIT_COMMITTER_NAME: 'Sam',
      GIT_COMMITTER_EMAIL: 'sam@example.com',
    },
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}
