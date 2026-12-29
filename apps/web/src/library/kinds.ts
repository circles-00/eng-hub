import type { DefaultRuleName, LibraryKind } from '@eng/contracts';

export const kinds: Record<LibraryKind, { name: string; plural: string; use: string }> = {
  rule: {
    name: 'Rule',
    plural: 'Rules',
    use: 'Every agent and review follows it.',
  },
  skill: {
    name: 'Skill',
    plural: 'Skills',
    use: 'An agent reads it when its description fits the work.',
  },
  agent: {
    name: 'Agent profile',
    plural: 'Agent profiles',
    use: 'A helper with its own instructions, for one kind of work.',
  },
};

/** The hub's own. */
export const defaultRuleWords: Record<DefaultRuleName, { title: string; use: string }> = {
  review: {
    title: 'Default review rules',
    use: 'For AI reviews: what they look for, and how they word findings.',
  },
  conflicts: {
    title: 'Default conflict rules',
    use: 'For “Fix conflicts”: how an agent merges, solves each conflict and tells what it did.',
  },
};
