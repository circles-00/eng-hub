import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Command,
  type ForwardedSocket,
  type MachineAccess,
  type MachineExecutor,
  type MachineProblem,
  type MachineResult,
  newId,
} from '@eng/core';
import { readFolder, writeFolder } from './folders';
import { type Process, readEnd, runProcess, startProcess, stopProcess } from './run-process';
import { script, toArguments } from './shell';
import { connectionProblem, type Ssh } from './ssh';
import type { Tailscale } from './tailscale';

const defaultTimeoutMs = 15_000;
const defaultLargestOutput = 5_000_000;
const forwardTimeoutMs = 15_000;

/** What programs on the hub's own computer need. The hub's own settings are not among them. */
const passedOn = ['PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR', 'XDG_RUNTIME_DIR'];

interface Options {
  tailscale: Tailscale;
  ssh: Ssh;
  socketFolder: string;
  /** The home folder of who the hub runs as. */
  home: string;
}

export function createExecutor({ tailscale, ssh, socketFolder, home }: Options): MachineExecutor {
  const environment: Record<string, string> = { HOME: home };
  for (const name of passedOn) environment[name] = process.env[name] ?? '';
  // SSH's messages are read by `connectionProblem`.
  const sshEnvironment = { HOME: home, PATH: environment.PATH ?? '', LC_ALL: 'C' };

  /** The process on the hub that runs a command on the machine. */
  async function prepare(machine: MachineAccess, command: Command) {
    const words = toArguments(command);
    const { login } = machine;
    const device = await tailscale.find(machine.device);
    if (!device.ok) return device;
    if (login) {
      const { address } = device.value;
      const sshWords = await ssh.command({ ...machine, login }, address, words);
      return ready({ words: sshWords, cwd: home, env: sshEnvironment });
    }
    // After a move to another host, this name belongs to a computer that needs SSH.
    if (!device.value.isHub) return failed('not_this_computer');
    return ready({ words, cwd: home, env: environment });
  }

  const executor: MachineExecutor = {
    async run(machine, { input, timeoutMs, largestOutput, ...command }) {
      const prepared = await prepare(machine, command);
      if (!prepared.ok) return prepared;
      const result = await runProcess(prepared.value, {
        input,
        timeoutMs: timeoutMs ?? defaultTimeoutMs,
        largestOutput: largestOutput ?? defaultLargestOutput,
      });
      if (!result.ok) return result;
      const problem =
        machine.login && connectionProblem(result.value.exitCode, result.value.errors);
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
          const problem = machine.login && connectionProblem(exitCode, errors);
          if (problem) return failed(problem);
          // The end of the shared connection ends it without a word.
          const isLost = machine.login && exitCode === 255 && errors === '';
          return isLost ? failed('no_answer') : ready({ exitCode, errors });
        }),
        stop: () => stopProcess(running),
      });
    },

    writeFolder: (machine, place, files) => writeFolder(executor, machine, place, files),
    readFolder: (machine, folder, limits) => readFolder(executor, machine, folder, limits),

    async forwardSocket(machine, path) {
      const { login } = machine;
      const answer = await executor.run(machine, script('pwd'));
      if (!answer.ok) return answer;
      const remote = join(new TextDecoder().decode(answer.value.output).trimEnd(), path);
      if (!login) return ready(ownSocket(remote));
      const device = await tailscale.find(machine.device);
      if (!device.ok) return device;
      const local = join(socketFolder, newId());
      const { address } = device.value;
      const words = await ssh.forward({ ...machine, login }, address, local, remote);
      const running = startProcess({ words, cwd: home, env: sshEnvironment });
      const errors = readEnd(running.stderr);
      if (await isListening(running, local)) {
        const closed = running.exited.then(() => rm(local, { force: true }));
        return ready({ path: local, closed, close: () => stopProcess(running) });
      }
      stopProcess(running);
      const code = running.exitCode;
      return failed(
        code === null ? 'took_too_long' : (connectionProblem(code, await errors) ?? 'failed'),
      );
    },

    disconnect: ssh.end,
  };
  return executor;
}

/** On the hub's own computer the socket itself can be used. */
function ownSocket(path: string): ForwardedSocket {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { path, closed: promise, close: resolve };
}

/** SSH makes the local socket once it is connected and signed in. */
async function isListening(running: Process, socket: string): Promise<boolean> {
  const giveUpAt = performance.now() + forwardTimeoutMs;
  while (running.exitCode === null && performance.now() < giveUpAt) {
    if (existsSync(socket)) return true;
    await Bun.sleep(20);
  }
  return false;
}

function ready<Value>(value: Value): { ok: true; value: Value } {
  return { ok: true, value };
}

function failed(problem: MachineProblem): MachineResult<never> {
  return { ok: false, problem };
}
