import { type ReviewTool, reviewToolNames } from '@eng/contracts';
import type { Tool } from '../tool';
import { agy } from './agy';
import { claude } from './claude';
import { codex } from './codex';

/** The tools that were shown to keep to a review's limits. Decision 0017 says how. */
export const tools: Partial<Record<ReviewTool, Tool>> = { claude, codex, agy };

/** The others, which are only looked for. */
export const unproven = [
  { tool: 'gemini', program: 'gemini', signInFile: '.gemini/oauth_creds.json' },
  { tool: 'opencode', program: 'opencode', signInFile: '.local/share/opencode/auth.json' },
  { tool: 'cursor', program: 'cursor-agent', signInFile: '.config/cursor/auth.json' },
  { tool: 'pi', program: 'pi', signInFile: '.pi/agent/auth.json' },
] as const satisfies { tool: ReviewTool; program: string; signInFile: string }[];

export const whyUnproven = (tool: ReviewTool) =>
  `The hub can't yet keep ${reviewToolNames[tool]} to what a review may do, so it is not offered.`;
