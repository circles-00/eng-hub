import { existsSync, rmSync } from 'node:fs';
import { agentProgram } from '@eng/agent-runtime';

/** Ends the runner of a session, which goes on without anybody otherwise. */
export function endRunner(session: string, home: string) {
  const program = Bun.which(agentProgram.program);
  if (!program) return;
  const folder = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`;
  // Asking for its status would start it.
  if (!existsSync(`${folder}/${agentProgram.program}/${session}.sock`)) return;
  const run = (...args: string[]) =>
    Bun.spawnSync([program, ...args], {
      env: {
        HOME: home,
        PATH: process.env.PATH ?? '',
        XDG_RUNTIME_DIR: folder,
        HC_SESSION: session,
      },
    }).stdout.toString();
  const ask = (...args: string[]) => JSON.parse(run(...args));
  // A shell is gone once it is ended, and then this has no answer.
  for (const { address } of ask('ls', '--json').terminals) run('kill', address);
  const { pid, holder } = ask('server', 'status', '--json');
  for (const each of [pid, holder.pid]) process.kill(each);
  const sockets = new Bun.Glob(`${session}*`).scanSync({
    cwd: `${folder}/${agentProgram.program}`,
    onlyFiles: false,
  });
  for (const socket of sockets) rmSync(`${folder}/${agentProgram.program}/${socket}`);
}
