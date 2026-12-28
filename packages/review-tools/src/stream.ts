import { withMentions } from './prompt';
import { type EventReader, isFields, type Outcome } from './tool';

/** Every tool here writes a JSON object per line. Anything else it writes is left out. */
export async function readStream(
  output: ReadableStream<Uint8Array>,
  read: EventReader,
): Promise<Outcome> {
  const outcome: Outcome = {
    sessionId: null,
    model: null,
    structuredOutput: undefined,
    resultText: null,
    error: null,
  };
  const decoder = new TextDecoder();
  let rest = '';

  const readLine = (line: string) => {
    const event = parse(line);
    if (isFields(event)) Object.assign(outcome, read(event));
  };

  for await (const chunk of output) {
    const lines = `${rest}${decoder.decode(chunk, { stream: true })}`.split('\n');
    rest = lines.pop() ?? '';
    lines.forEach(readLine);
  }
  readLine(rest + decoder.decode());
  return outcome;
}

function parse(line: string): unknown {
  try {
    return JSON.parse(line, (_, value) =>
      typeof value === 'string' ? withMentions(value) : value,
    );
  } catch {
    return undefined;
  }
}
