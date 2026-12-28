import type {
  ConversationSighting,
  MachineAccess,
  MachineExecutor,
  RunningCommand,
} from '@eng/core';
import { z } from 'zod';
import { parseJson } from '../connection';
import { ownPath } from '../own-path';

const answerMs = 15_000;

/** Why reading ended. `later`: there is nothing to read yet. */
export type Ending = 'later' | Exclude<ConversationSighting, { ok: true }>['problem'];

const noProgram = 95;
const programScript = `${ownPath}
cd "$1" 2>/dev/null || cd
shift
command -v "$1" >/dev/null 2>&1 || exit ${noProgram}
exec "$@"
`;

const rpcSchema = z.object({
  id: z.number().optional(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
  params: z.object({ update: z.unknown() }).optional(),
});

export type Answer = { ok: true; result: unknown } | { ok: false; message: string };

/** Talks to a tool that answers questions about its conversations, in lines of JSON. */
export async function openTool(
  { stream }: Pick<MachineExecutor, 'stream'>,
  machine: MachineAccess,
  folder: string,
  words: string[],
  onUpdate: (update: unknown) => void = () => {},
) {
  const started = await stream(machine, {
    program: '/bin/sh',
    args: ['-c', programScript, 'sh', folder, ...words],
  });
  if (!started.ok) return started;
  const running = started.value;
  const waiting = new Map<number, (answer: Answer) => void>();
  let lastId = 0;
  const over = readLines(running, (line) => {
    const message = rpcSchema.safeParse(parseJson(line)).data;
    if (!message) return;
    if (message.id === undefined) return onUpdate(message.params?.update);
    waiting.get(message.id)?.(
      message.error
        ? { ok: false, message: message.error.message }
        : { ok: true, result: message.result },
    );
  }).then(() => {
    for (const settle of waiting.values()) settle({ ok: false, message: 'It ended' });
  });
  const send = (message: object) =>
    running.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).catch(running.stop);
  return {
    ok: true as const,
    value: {
      async ask(method: string, params: object): Promise<Answer> {
        lastId += 1;
        const id = lastId;
        const { promise, resolve } = Promise.withResolvers<Answer>();
        waiting.set(id, resolve);
        const timer = setTimeout(() => resolve({ ok: false, message: 'No answer' }), answerMs);
        void send({ id, method, params });
        const answer = await promise;
        clearTimeout(timer);
        waiting.delete(id);
        return answer;
      },
      tell: (method: string) => send({ method }),
      stop: running.stop,
      /** Why it can't go on: the machine is gone, or the tool can't read this conversation. */
      async whyNot(): Promise<Ending> {
        running.stop();
        await over;
        const ended = await running.ended;
        return ended.ok ? { kind: 'unreadable' } : { kind: 'machine', problem: ended.problem };
      },
    },
  };
}

export async function readLines({ output }: RunningCommand, onLine: (line: string) => void) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of output) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line) onLine(line);
  }
}
