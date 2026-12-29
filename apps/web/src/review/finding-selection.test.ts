import { expect, test } from 'bun:test';
import type { Agent, Remark } from '@eng/contracts';
import { agentForFinding } from '../agents/fix-finding';
import {
  fixableFindingNotes,
  selectedFindingIds,
  toggleFindingSelection,
} from './finding-selection';
import type { Note } from './rows';

function makeRemark(id: string, overrides: Partial<Remark> = {}): Remark {
  return {
    id,
    author: 'ai',
    place: { kind: 'lines', path: 'src/retry.ts', side: 'new', start: 1, end: 1 },
    outdated: false,
    severity: 'critical',
    text: `Finding ${id}`,
    originalText: null,
    explanation: null,
    evidence: null,
    suggestion: null,
    possibleDuplicateOf: null,
    decision: 'undecided',
    posted: null,
    mayBePosted: false,
    fix: null,
    createdAt: '2026-12-28T10:00:00Z',
    ...overrides,
  };
}

function makeNote(remark: Remark): Note {
  return { kind: 'remark', id: remark.id, place: remark.place, outdated: remark.outdated, remark };
}

test('fixableFindingNotes keeps active AI findings and excludes user comments and dismissed ones', () => {
  const f1 = makeRemark('f1');
  const f2 = makeRemark('f2', { decision: 'accepted' });
  const dismissed = makeRemark('f3', { decision: 'dismissed' });
  const human = makeRemark('u1', { author: 'user', severity: null });
  const typed: Note = {
    kind: 'typed',
    id: 'typed:1',
    place: { kind: 'change' },
    outdated: false,
    begunOn: undefined,
  };
  const notes = [makeNote(f1), makeNote(human), makeNote(f2), makeNote(dismissed), typed];

  expect(fixableFindingNotes(notes).map(({ id }) => id)).toEqual(['f1', 'f2']);
});

test('toggleFindingSelection toggles single items and Shift-click ranges', () => {
  const ids = ['f1', 'f2', 'f3', 'f4'];
  const first = toggleFindingSelection(new Set(), ids, 'f1', undefined);
  expect([...first]).toEqual(['f1']);

  const range = toggleFindingSelection(first, ids, 'f3', 'f1');
  expect(selectedFindingIds(range, ids)).toEqual(['f1', 'f2', 'f3']);

  const cleared = toggleFindingSelection(range, ids, 'f2', 'f3');
  expect(selectedFindingIds(cleared, ids)).toEqual(['f1']);
});

test('selectedFindingIds preserves review order and drops findings that were dismissed', () => {
  const selected = new Set(['f3', 'f1', 'gone']);
  expect(selectedFindingIds(selected, ['f1', 'f2', 'f3'])).toEqual(['f1', 'f3']);
});

test('agentForFinding links every finding in a multi-finding agent to that agent', () => {
  const agent: Agent = {
    id: 'agent-9',
    title: 'Fix 2 review findings in northwind/storefront',
    state: 'working',
    doing: null,
    problem: null,
    turn: 1,
    waiting: [],
    comments: null,
    machineId: 'm1',
    device: 'laptop',
    repository: 'northwind/storefront',
    source: { kind: 'findings', changeId: 'c1', remarkIds: ['f1', 'f2'] },
    ...{ tool: 'claude' as const, model: null, outside: false, permissions: 'manual' as const },
    folder: '/tmp/worktree',
    branch: 'agent/fix-2',
    conversation: null,
    startedAt: '2026-12-28T10:00:00Z',
    changedAt: '2026-12-28T10:00:00Z',
  };

  expect(agentForFinding([agent], 'f1')?.id).toBe('agent-9');
  expect(agentForFinding([agent], 'f2')?.id).toBe('agent-9');
  expect(agentForFinding([agent], 'f3')).toBeUndefined();
});
