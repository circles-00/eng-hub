import { withMentions } from './prompt';

/** Parsed outcome from consuming a Claude Code `stream-json` output stream. */
export interface StreamOutcome {
  sessionId: string | null;
  structuredOutput: unknown;
  resultText: string | null;
  /** What Claude said went wrong. Null when nothing did. */
  error: string | null;
}

export interface StreamCallbacks {
  onProgress?: ((step: string) => void) | undefined;
  onChunk?: ((chunk: string) => void) | undefined;
}

/** Reads what `claude -p --output-format stream-json --verbose` writes, a JSON object per line. */
export async function readClaudeStream(
  output: ReadableStream<Uint8Array>,
  folder: string,
  callbacks: StreamCallbacks,
): Promise<StreamOutcome> {
  const reader = output.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sessionId: string | null = null;
  let structuredOutput: unknown;
  let resultText: string | null = null;
  let hasSpoken = false;
  let error: string | null = null;

  const processLine = (raw: string) => {
    const line = raw.trim();
    if (line === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line, (_, value) =>
        typeof value === 'string' ? withMentions(value) : value,
      );
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    if (typeof parsed.session_id === 'string' && parsed.session_id !== '') {
      sessionId = parsed.session_id;
    }

    const type = parsed.type;
    if (type === 'system' && parsed.subtype === 'init') {
      callbacks.onProgress?.('Reading the change');
      return;
    }

    if (type === 'stream_event' && isRecord(parsed.event)) {
      const { event } = parsed;
      // Claude may say something before it reads a file and go on afterwards.
      if (event.type === 'message_start' && hasSpoken) callbacks.onChunk?.('\n\n');
      if (event.type === 'message_start') hasSpoken = false;
      const delta = event.type === 'content_block_delta' && isRecord(event.delta) && event.delta;
      if (delta && delta.type === 'text_delta' && typeof delta.text === 'string') {
        hasSpoken = true;
        callbacks.onChunk?.(delta.text);
      }
      return;
    }

    if (type === 'assistant' && isRecord(parsed.message) && Array.isArray(parsed.message.content)) {
      for (const block of parsed.message.content) {
        if (!isRecord(block) || block.type !== 'tool_use' || typeof block.name !== 'string')
          continue;
        const step = describeToolUse(block.name, isRecord(block.input) ? block.input : {}, folder);
        if (step) callbacks.onProgress?.(step);
      }
      return;
    }

    if (type === 'result') {
      structuredOutput = parsed.structured_output;
      if (typeof parsed.result === 'string') resultText = parsed.result;
      if (parsed.is_error === true) {
        const errors = Array.isArray(parsed.errors) ? parsed.errors.map(String) : [];
        error = resultText || errors.join(' ');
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

  return { sessionId, structuredOutput, resultText, error };
}

function describeToolUse(
  name: string,
  input: Record<string, unknown>,
  folder: string,
): string | null {
  const textOf = (key: string) => {
    const value = input[key];
    return typeof value === 'string' ? value.replace(`${folder}/`, '').slice(0, 200) : '';
  };
  switch (name) {
    case 'Read':
      return `Reading ${textOf('file_path')}`;
    case 'Grep':
      return `Searching for ${textOf('pattern')}`;
    case 'Glob':
      return `Looking for ${textOf('pattern')}`;
    case 'Skill':
      return `Using the skill ${textOf('skill').replace(/^eng-system:/, '')}`;
    case 'StructuredOutput':
      return 'Writing the findings';
    default:
      return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
