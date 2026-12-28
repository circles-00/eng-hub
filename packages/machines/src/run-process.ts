import type { CommandResult, MachineResult } from '@eng/core';

const keptErrors = 4_000;

interface ProcessOptions {
  words: readonly string[];
  cwd: string;
  env: Record<string, string>;
}

export function startProcess({ words, cwd, env }: ProcessOptions) {
  return Bun.spawn([...words], {
    cwd,
    env,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    // A group of its own, so that stopping it also stops what it started.
    detached: true,
  });
}

export type Process = ReturnType<typeof startProcess>;

export function stopProcess({ pid }: Process): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // It has ended by itself.
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
  }
}

interface Limits {
  input?: string | Uint8Array<ArrayBuffer> | undefined;
  timeoutMs: number;
  largestOutput: number;
}

/** Runs to the end, or stops it at a limit. */
export async function runProcess(
  options: ProcessOptions,
  { input, timeoutMs, largestOutput }: Limits,
): Promise<MachineResult<CommandResult>> {
  const running = startProcess(options);
  const timeout = Promise.withResolvers<'took_too_long'>();
  const timer = setTimeout(() => timeout.resolve('took_too_long'), timeoutMs);
  const work = Promise.all([
    readUpTo(running.stdout, largestOutput),
    readEnd(running.stderr),
    running.exited,
    send(running, input),
  ]);
  const result = await Promise.race([work, timeout.promise]);
  clearTimeout(timer);
  if (result === 'took_too_long') {
    stopProcess(running);
    return { ok: false, problem: result };
  }
  const [output, errors, exitCode] = result;
  if (output === undefined) return { ok: false, problem: 'too_much_output' };
  return { ok: true, value: { output, errors, exitCode } };

  async function readUpTo(stream: ReadableStream<Uint8Array>, largest: number) {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > largest) {
        stopProcess(running);
        return undefined;
      }
      chunks.push(chunk);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
}

/** Keeps only the end, however much there is. */
export async function readEnd(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of stream) {
    text = (text + decoder.decode(chunk, { stream: true })).slice(-keptErrors);
  }
  return text;
}

async function send({ stdin }: Process, input: Limits['input']): Promise<void> {
  try {
    if (input !== undefined) stdin.write(input);
    await stdin.end();
  } catch (error) {
    // It ended without reading everything. Its exit code tells the rest.
    if (!(error instanceof Error && 'code' in error && error.code === 'EPIPE')) throw error;
  }
}
