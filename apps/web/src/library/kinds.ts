import type { LibraryKind } from '@eng/contracts';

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
