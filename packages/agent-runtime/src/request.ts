import { Socket } from 'node:net';
import { z } from 'zod';

const answerSchema = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});

export type Answer =
  | { ok: true; result: unknown }
  /** `no_server`: nothing listens. `silent`: it was asked, and did not answer in time. */
  | { ok: false; reason: 'no_server' | 'silent' }
  | { ok: false; reason: 'refused'; code: string };

function readAnswer(text: string) {
  try {
    return answerSchema.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** Asks one thing over a socket. The server takes one request per connection. */
export function request(
  socketPath: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number,
): Promise<Answer> {
  const { promise, resolve } = Promise.withResolvers<Answer>();
  const chunks: Buffer[] = [];
  const socket = new Socket();
  const timer = setTimeout(() => finish({ ok: false, reason: 'silent' }), timeoutMs);
  function finish(answer: Answer) {
    clearTimeout(timer);
    socket.destroy();
    resolve(answer);
  }
  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
    if (!chunk.includes(10)) return;
    const answer = readAnswer(Buffer.concat(chunks).toString());
    if (!answer) return finish({ ok: false, reason: 'refused', code: 'not_understood' });
    const { result, error } = answer;
    finish(error ? { ok: false, reason: 'refused', code: error.code } : { ok: true, result });
  });
  socket.on('error', () => finish({ ok: false, reason: 'no_server' }));
  // Bun tells no `close` when the other side ends the connection at once.
  socket.on('end', () => finish({ ok: false, reason: 'no_server' }));
  socket.on('close', () => finish({ ok: false, reason: 'no_server' }));
  // Last, because Bun tells at once that there is no such socket.
  socket.connect(socketPath, () => {
    socket.write(`${JSON.stringify({ id: '1', method, params })}\n`);
  });
  return promise;
}
