/** Parsed outcome from consuming a Claude Code `stream-json` output stream. */
export interface StreamOutcome {
  sessionId: string | null;
  structuredOutput: unknown;
  resultText: string | null;
  assistantText: string;
  isError: boolean;
  errorText: string | null;
}

export interface StreamCallbacks {
  onProgress?: (step: string) => void;
  onChunk?: (chunk: string) => void;
}

/** Reads NDJSON lines from a `claude -p --output-format stream-json --verbose` stream. */
export async function readClaudeStream(
  output: ReadableStream<Uint8Array>,
  callbacks: StreamCallbacks,
): Promise<StreamOutcome> {
  const reader = output.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sessionId: string | null = null;
  let structuredOutput: unknown;
  let resultText: string | null = null;
  let assistantText = '';
  let sawDelta = false;
  let isError = false;
  let errorText: string | null = null;

  const processLine = (raw: string) => {
    const line = raw.trim();
    if (line === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    if (typeof parsed.session_id === 'string' && parsed.session_id !== '') {
      sessionId = parsed.session_id;
    }

    const type = parsed.type;
    if (type === 'system' && parsed.subtype === 'init') {
      callbacks.onProgress?.('Starting review');
      return;
    }

    if (type === 'stream_event' && isRecord(parsed.event)) {
      const event = parsed.event;
      if (
        event.type === 'content_block_delta' &&
        isRecord(event.delta) &&
        event.delta.type === 'text_delta' &&
        typeof event.delta.text === 'string'
      ) {
        sawDelta = true;
        assistantText += event.delta.text;
        callbacks.onChunk?.(event.delta.text);
      }
      return;
    }

    if (type === 'assistant' && isRecord(parsed.message) && Array.isArray(parsed.message.content)) {
      for (const block of parsed.message.content) {
        if (!isRecord(block)) continue;
        if (block.type === 'tool_use' && typeof block.name === 'string') {
          const step = describeToolUse(block.name, isRecord(block.input) ? block.input : undefined);
          if (step) callbacks.onProgress?.(step);
        } else if (block.type === 'text' && typeof block.text === 'string' && !sawDelta) {
          assistantText += block.text;
          callbacks.onChunk?.(block.text);
        }
      }
      return;
    }

    if (type === 'result') {
      if (parsed.structured_output !== undefined) structuredOutput = parsed.structured_output;
      if (typeof parsed.result === 'string') resultText = parsed.result;
      if (
        parsed.is_error === true ||
        (typeof parsed.subtype === 'string' && parsed.subtype.startsWith('error'))
      ) {
        isError = true;
        if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
          errorText = parsed.errors.map(String).join(' ');
        } else if (typeof parsed.result === 'string' && parsed.result.trim() !== '') {
          errorText = parsed.result.trim();
        } else {
          errorText = `Claude returned ${String(parsed.subtype ?? 'an error')}.`;
        }
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim() !== '') processLine(buffer);
  } finally {
    reader.releaseLock();
  }

  return { sessionId, structuredOutput, resultText, assistantText, isError, errorText };
}

function describeToolUse(name: string, input: Record<string, unknown> | undefined): string | null {
  if (name === 'Read') {
    const filePath = typeof input?.file_path === 'string' ? shortPath(input.file_path) : null;
    return filePath ? `Reading ${filePath}` : 'Reading files';
  }
  if (name === 'Grep') {
    const pattern = typeof input?.pattern === 'string' ? input.pattern.slice(0, 48) : null;
    return pattern ? `Searching for "${pattern}"` : 'Searching code';
  }
  if (name === 'Glob') {
    const pattern = typeof input?.pattern === 'string' ? input.pattern.slice(0, 48) : null;
    return pattern ? `Checking files matching ${pattern}` : 'Listing files';
  }
  return null;
}

function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length <= 3 ? path : parts.slice(-3).join('/');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Detects whether Claude rejected a `--resume` because the session is missing or expired. */
export function isSessionUnavailable(text: string): boolean {
  return /no conversation found|session.*not found|could not find.*session|invalid session|unknown session|expired/i.test(
    text,
  );
}
