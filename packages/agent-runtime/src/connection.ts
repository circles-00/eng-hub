import type {
  AgentHost,
  AgentProblem,
  AgentResult,
  MachineExecutor,
  MachineProblem,
  RunningCommand,
} from '@eng/core';
import { z } from 'zod';
import { agentProgram } from './program';

const connectMs = 15_000;
const headerBytes = 9;
const kinds = { data: 0, credit: 1, close: 2, resize: 3 };

const answerSchema = z.object({
  id: z.number(),
  result: z.unknown().optional(),
  error: z.object({ data: z.object({ kind: z.string() }).optional() }).optional(),
});

const noRunner = 91;
const notRunning = 93;

/**
 * `connect` starts the program that keeps agents running where it does not run. Only starting an
 * agent may do that, and not looking for one.
 */
const connectScript = `
session=$1 may_start=$2
PATH=$HOME/.local/bin:$PATH:/opt/homebrew/bin:/usr/local/bin
export PATH
unset HC_TERMINAL_ID HC_TERMINAL_SOCKET HC_SCOPE HC_SOCKET HC_SESSION
command -v ${agentProgram.program} >/dev/null 2>&1 || exit ${noRunner}
if [ "$may_start" = no ] && [ "$(uname)" = Linux ]; then
  runs=no
  for folder in "$XDG_RUNTIME_DIR" "/run/user/$(id -u)"; do
    [ -S "$folder/${agentProgram.program}/\${session:-default}.sock" ] && runs=yes
  done
  [ "$runs" = yes ] || exit ${notRunning}
fi
LANG=\${LANG:-C.UTF-8}
export LANG
exec ${agentProgram.program} connect \${session:+--session "$session"}
`;

type Listener = (
  part: { data: Uint8Array } | { columns: number; rows: number } | { ended: true },
) => void;

export type Refusal = { refusal: string };
export type Asked = AgentResult<unknown> | ({ ok: false; problem: AgentProblem } & Refusal);

/** One line to the program that keeps agents running, for all that the hub asks of it. */
export interface Connection {
  ask(method: string, params: Record<string, unknown>, limitMs: number): Promise<Asked>;
  /** Listens to a stream that an answer named. */
  listen(channel: number, listener: Listener): void;
  type(channel: number, keys: string): void;
  hangUp(channel: number): void;
  close(): void;
  closed: Promise<MachineProblem | 'no_runner' | 'not_running'>;
}

/** `not_running` when nothing runs there and it may not be started. */
export async function connect(
  { stream }: Pick<MachineExecutor, 'stream'>,
  { machine, session }: AgentHost,
  mayStart: boolean,
): Promise<AgentResult<Connection>> {
  const started = await stream(machine, {
    program: '/bin/sh',
    args: ['-c', connectScript, 'sh', session ?? '', mayStart ? 'yes' : 'no'],
  });
  if (!started.ok) return failed({ kind: 'machine', problem: started.problem });
  const connection = talk(started.value);
  const greeted = await connection.ask('hello', { framed: true, generation: 1 }, connectMs);
  if (greeted.ok) return { ok: true, value: connection };
  connection.close();
  const reason = await connection.closed;
  if (reason === 'no_runner' || reason === 'not_running') return failed({ kind: reason });
  return failed({ kind: 'machine', problem: reason });
}

function talk(running: RunningCommand): Connection {
  const waiting = new Map<number, (answer: Asked) => void>();
  const listeners = new Map<number, Listener>();
  /** What came on a stream before anybody could listen, because the answer that names it is read later. */
  const early = new Map<number, Parameters<Listener>[0][]>();
  const encoder = new TextEncoder();
  let lastId = 0;
  let isFramed = false;
  let written: Promise<void> = Promise.resolve();

  function write(bytes: Uint8Array) {
    written = written.then(() => running.write(bytes)).catch(() => running.stop());
  }

  function send(channel: number, kind: number, payload: Uint8Array) {
    const frame = new Uint8Array(headerBytes + payload.length);
    const view = new DataView(frame.buffer);
    view.setUint32(0, channel, true);
    view.setUint8(4, kind);
    view.setUint32(5, payload.length, true);
    frame.set(payload, headerBytes);
    write(frame);
  }

  function tell(channel: number, part: Parameters<Listener>[0]) {
    const listener = listeners.get(channel);
    if (listener) listener(part);
    else early.set(channel, [...(early.get(channel) ?? []), part]);
  }

  function receive(text: string) {
    const answer = answerSchema.safeParse(parseJson(text));
    if (!answer.success) return;
    const { id, result, error } = answer.data;
    const settle = waiting.get(id);
    waiting.delete(id);
    settle?.(
      error
        ? { ...failed({ kind: 'machine', problem: 'failed' }), refusal: error.data?.kind ?? '' }
        : { ok: true, value: result },
    );
  }

  async function read() {
    let rest: Uint8Array = new Uint8Array();
    for await (const chunk of running.output) {
      rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
      if (!isFramed) {
        const end = rest.indexOf(10);
        if (end < 0) continue;
        receive(new TextDecoder().decode(rest.subarray(0, end)));
        rest = rest.subarray(end + 1);
        isFramed = true;
      }
      while (rest.length >= headerBytes) {
        const view = new DataView(rest.buffer, rest.byteOffset, rest.byteLength);
        const channel = view.getUint32(0, true);
        const kind = view.getUint8(4);
        const end = headerBytes + view.getUint32(5, true);
        if (rest.length < end) break;
        const data = rest.slice(headerBytes, end);
        rest = rest.subarray(end);
        if (kind === kinds.close) tell(channel, { ended: true });
        if (kind === kinds.resize) {
          const size = new DataView(data.buffer);
          tell(channel, { columns: size.getUint16(0, true), rows: size.getUint16(2, true) });
        }
        if (kind !== kinds.data) continue;
        if (channel === 0) receive(new TextDecoder().decode(data));
        else {
          tell(channel, { data });
          const consumed = new Uint8Array(4);
          new DataView(consumed.buffer).setUint32(0, data.length, true);
          send(channel, kinds.credit, consumed);
        }
      }
    }
  }

  const closed = (async () => {
    await read().catch(() => running.stop());
    const ended = await running.ended;
    for (const listener of listeners.values()) listener({ ended: true });
    const problem = !ended.ok
      ? ended.problem
      : ended.value.exitCode === noRunner
        ? 'no_runner'
        : ended.value.exitCode === notRunning
          ? 'not_running'
          : 'no_answer';
    const kind = problem === 'no_runner' || problem === 'not_running' ? problem : undefined;
    for (const settle of waiting.values()) {
      settle(failed(kind ? { kind } : { kind: 'machine', problem: 'no_answer' }));
    }
    waiting.clear();
    return problem;
  })();

  return {
    ask(method, params, limitMs) {
      lastId += 1;
      const id = lastId;
      const { promise, resolve } = Promise.withResolvers<Asked>();
      const timer = setTimeout(() => {
        waiting.delete(id);
        resolve(failed({ kind: 'machine', problem: 'no_answer' }));
      }, limitMs);
      waiting.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      const request = encoder.encode(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      if (isFramed) send(0, kinds.data, request);
      else write(Buffer.concat([request, encoder.encode('\n')]));
      return promise;
    },
    listen(channel, listener) {
      listeners.set(channel, listener);
      for (const part of early.get(channel) ?? []) listener(part);
      early.delete(channel);
    },
    type: (channel, keys) => send(channel, kinds.data, encoder.encode(keys)),
    hangUp(channel) {
      listeners.set(channel, () => {});
      send(channel, kinds.close, encoder.encode('{}'));
    },
    close: running.stop,
    closed,
  };
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
