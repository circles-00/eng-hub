import type {
  Command,
  MachineAccess,
  MachineExecutor,
  MachineProblem,
  MachineResult,
} from '@eng/core';
import { readFolder, writeFolder } from './folders';
import type { Locator } from './locator';
import { readEnd, runProcess, startProcess, stopProcess } from './run-process';
import { toArguments } from './shell';
import { connectionProblem, type Ssh } from './ssh';

const defaultTimeoutMs = 15_000;
const defaultLargestOutput = 5_000_000;

/** What programs on the hub's own computer need. The hub's own settings are not among them. */
const passedOn = ['PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR', 'XDG_RUNTIME_DIR'];

interface Options {
  locator: Locator;
  /** Whether a device is the computer the hub runs on. */
  checkOwn: (device: string) => Promise<MachineResult<void>>;
  ssh: Ssh;
  /** The home folder of who the hub runs as. */
  home: string;
}

/** A user that the machine refused is not tried again for this long, or it locks the hub out. */
const refusedMs = 30_000;
const aliveMs = 2_000;

export function createExecutor({ locator, checkOwn, ssh, home }: Options) {
  const refusals = new Map<string, number>();
  const loginOf = ({ device, login }: MachineAccess) =>
    `${login?.user} ${login?.hostKey} ${device}`;

  const environment: Record<string, string> = { HOME: home };
  for (const name of passedOn) environment[name] = process.env[name] ?? '';
  if (home === process.env.HOME && process.env.DBUS_SESSION_BUS_ADDRESS) {
    environment.DBUS_SESSION_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;
  }
  // SSH's messages are read by `connectionProblem`.
  const sshEnvironment = { HOME: home, PATH: environment.PATH ?? '', LC_ALL: 'C' };

  /** The process on the hub that runs a command on the machine. */
  async function prepare(machine: MachineAccess, command: Command) {
    const words = toArguments(command);
    const { login } = machine;
    if (login) {
      const since = refusals.get(loginOf(machine));
      if (since !== undefined && performance.now() - since < refusedMs) {
        return failed('access_refused');
      }
      const address = await locator.locate(machine);
      if (!address.ok) return address;
      const sshWords = await ssh.command({ ...machine, login }, address.value, words);
      return ready({ words: sshWords, cwd: home, env: sshEnvironment });
    }
    const own = await checkOwn(machine.device);
    if (!own.ok) return own;
    return ready({ words, cwd: home, env: environment });
  }

  /** What was wrong with the connection, if anything was. */
  function findProblem(machine: MachineAccess, exitCode: number, errors: string) {
    const problem = machine.login ? connectionProblem(exitCode, errors) : undefined;
    if (problem === 'access_refused') refusals.set(loginOf(machine), performance.now());
    else if (machine.login) refusals.delete(loginOf(machine));
    if (problem) locator.forget(machine);
    return problem;
  }

  const executor: MachineExecutor = {
    async run(
      machine,
      { input, timeoutMs = defaultTimeoutMs, largestOutput = defaultLargestOutput, ...command },
    ) {
      const until = performance.now() + timeoutMs;
      const prepared = await Promise.race([
        prepare(machine, command),
        Bun.sleep(timeoutMs).then(() => failed('took_too_long')),
      ]);
      if (!prepared.ok) return prepared;
      const result = await runProcess(prepared.value, {
        input,
        timeoutMs: Math.max(until - performance.now(), 0),
        largestOutput,
      });
      if (!result.ok) {
        if (result.problem === 'took_too_long') locator.forget(machine);
        return result;
      }
      const problem = findProblem(machine, result.value.exitCode, result.value.errors);
      return problem ? failed(problem) : result;
    },

    async stream(machine, command) {
      const prepared = await prepare(machine, command);
      if (!prepared.ok) return prepared;
      const running = startProcess(prepared.value);
      const { stdin } = running;
      return ready({
        output: running.stdout,
        async write(input) {
          stdin.write(input);
          await stdin.flush();
        },
        endInput: () => void stdin.end(),
        ended: Promise.all([running.exited, readEnd(running.stderr)]).then(([exitCode, errors]) => {
          const problem = findProblem(machine, exitCode, errors);
          if (problem) return failed(problem);
          // The end of the shared connection ends it without a word.
          const isLost = machine.login && exitCode === 255 && errors === '';
          if (!isLost) return ready({ exitCode, errors });
          locator.forget(machine);
          return failed('no_answer');
        }),
        stop: () => stopProcess(running),
      });
    },

    writeFolder: (machine, place, files) => writeFolder(executor, machine, place, files),
    readFolder: (machine, folder, limits) => readFolder(executor, machine, folder, limits),

    disconnect: ssh.end,
  };
  /** Whether it answers over the connection that is open, without making another one. */
  async function answersOnOpen(machine: MachineAccess, address: string): Promise<boolean> {
    const { login } = machine;
    if (!login || !ssh.isOpen(machine, address)) return false;
    const words = await ssh.command({ ...machine, login }, address, ['true']);
    const result = await runProcess(
      { words, cwd: home, env: sshEnvironment },
      { timeoutMs: aliveMs, largestOutput: 10_000 },
    );
    return result.ok && result.value.exitCode === 0;
  }

  return {
    executor,
    answersOnOpen,
    async signIn(machine: MachineAccess): Promise<void> {
      await executor.run(machine, { program: 'true' });
    },
    tryAgain(machine: MachineAccess): void {
      refusals.delete(loginOf(machine));
      locator.tryAgain(machine);
    },
  };
}

function ready<Value>(value: Value): { ok: true; value: Value } {
  return { ok: true, value };
}

function failed(problem: MachineProblem): MachineResult<never> {
  return { ok: false, problem };
}
