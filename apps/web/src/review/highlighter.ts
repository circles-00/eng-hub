import type { DiffLine } from '@eng/diff';
import type { HighlightAnswer, HighlightRequest } from './highlight.worker';
import { languageOf } from './language-of';
import type { Tokens } from './tokens';

type Block = readonly DiffLine[];

export type Highlighter = ReturnType<typeof createHighlighter>;

/** Colours code in a worker, so that reading and scrolling never wait for it. */
export function createHighlighter() {
  const worker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' });
  const tokens = new WeakMap<DiffLine, Tokens>();
  const asked = new WeakSet<Block>();
  const listeners = new Set<() => void>();
  let waiting: { path: string; blocks: Block[] }[] = [];
  let running: Block[] | undefined;
  let version = 0;

  function sendNext() {
    // The latest first: that is what is on the screen now.
    const next = waiting.pop();
    const language = next && languageOf(next.path);
    if (!next || !language) return;
    running = next.blocks;
    worker.postMessage({
      id: version,
      language,
      blocks: next.blocks.map((lines) => lines.map(({ text }) => text)),
    } satisfies HighlightRequest);
  }

  worker.addEventListener('message', ({ data }: MessageEvent<HighlightAnswer>) => {
    for (const [index, lines] of (running ?? []).entries()) {
      const found = data.blocks[index];
      for (const [at, line] of lines.entries()) if (found?.[at]) tokens.set(line, found[at]);
    }
    running = undefined;
    version += 1;
    for (const listener of listeners) listener();
    sendNext();
  });

  return {
    /** Each block is code that follows on from line to line. */
    ask(path: string, blocks: readonly Block[]) {
      if (!languageOf(path)) return;
      const fresh = blocks.filter((block) => !asked.has(block));
      if (fresh.length === 0) return;
      for (const block of fresh) asked.add(block);
      waiting.push({ path, blocks: fresh });
      if (!running) sendNext();
    },
    tokensOf: (line: DiffLine) => tokens.get(line),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    stop() {
      waiting = [];
      worker.terminate();
    },
  };
}
