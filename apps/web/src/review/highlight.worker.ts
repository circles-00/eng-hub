import type { Language } from './languages';
import { tokenize } from './tokenize';
import type { Tokens } from './tokens';

export interface HighlightRequest {
  id: number;
  language: Language;
  blocks: string[][];
}

export interface HighlightAnswer {
  id: number;
  blocks: Tokens[][];
}

addEventListener('message', async ({ data }: MessageEvent<HighlightRequest>) => {
  const { id, language, blocks } = data;
  // Code without colours can still be read, so a grammar that fails is no reason to stop.
  const answer = await tokenize(language, blocks).catch(() => []);
  postMessage({ id, blocks: answer } satisfies HighlightAnswer);
});
