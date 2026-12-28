import {
  createCssVariablesTheme,
  createHighlighterCore,
  type HighlighterCore,
} from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import { type Language, languages } from './languages';
import { type Tokens, tokenKinds } from './tokens';

const theme = createCssVariablesTheme({ name: 'names', variablePrefix: '' });
// Longer lines are not read by people. They would only keep the ones after them waiting.
const longestLine = 1_000;

let highlighter: Promise<HighlighterCore> | undefined;

/** Reads each block as code of its own and gives the tokens of each of its lines. */
export async function tokenize(language: Language, blocks: string[][]): Promise<Tokens[][]> {
  // Without WebAssembly, which the hub's content policy refuses.
  highlighter ??= createHighlighterCore({
    themes: [theme],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  const shiki = await highlighter;
  await shiki.loadLanguage(languages[language]);
  return blocks.map((lines) =>
    shiki
      .codeToTokensBase(lines.join('\n'), {
        lang: language,
        theme: 'names',
        tokenizeMaxLineLength: longestLine,
        // Per line. The first one also builds the grammar, which takes a slow device long.
        tokenizeTimeLimit: 5_000,
      })
      .map((tokens) => tokens.flatMap(({ content, color }) => [content.length, kindOf(color)])),
  );
}

function kindOf(colour = ''): number {
  return Math.max(
    0,
    tokenKinds.findIndex((kind) => kind && colour.startsWith(`var(token-${kind}`)),
  );
}
