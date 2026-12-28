import { expect, test } from 'bun:test';
import type { AiReview, FollowUpThread } from '@eng/contracts';
import { mergeAiReview, mergeFollowUp } from './merge-live';

const baseReview: AiReview = {
  id: 'rev-1',
  changeId: 'ch-1',
  commit: 'a'.repeat(40),
  tool: 'claude',
  model: null,
  effort: null,
  machineId: 'm1',
  machineName: 'laptop',
  state: 'running',
  steps: [{ at: '2026-01-01T00:00:00.000Z', text: 'Syncing' }],
  progress: 'Syncing',
  summary: null,
  verdict: null,
  ticketCoverage: null,
  unreadTicket: null,
  findingsAdded: 0,
  findingsSuppressed: 0,
  findingsKnown: 0,
  notGiven: [],
  unreadable: 0,
  canFollowUp: false,
  problem: null,
  startedAt: '2026-01-01T00:00:00.000Z',
  finishedAt: null,
};

test('mergeAiReview never downgrades a newer live progress or finished state with a stale HTTP response', () => {
  const progressed: AiReview = {
    ...baseReview,
    steps: [...baseReview.steps, { at: '2026-01-01T00:00:01.000Z', text: 'Reading file' }],
    progress: 'Reading file',
  };
  expect(mergeAiReview(progressed, baseReview)).toBe(progressed);

  const finished: AiReview = {
    ...progressed,
    state: 'finished',
    progress: null,
    summary: 'Done',
    verdict: 'approve',
    canFollowUp: true,
    finishedAt: '2026-01-01T00:00:02.000Z',
  };
  expect(mergeAiReview(finished, baseReview)).toBe(finished);

  // A brand-new review ID always replaces the previous review.
  const nextRun: AiReview = { ...baseReview, id: 'rev-2' };
  expect(mergeAiReview(finished, nextRun)).toBe(nextRun);
});

test('mergeFollowUp never downgrades streamed chunks or a completed reply with a stale response', () => {
  const started: FollowUpThread = {
    id: 't1',
    changeId: 'ch-1',
    reviewId: 'rev-1',
    remarkId: null,
    place: { kind: 'change' },
    state: 'answering',
    streaming: '',
    problem: null,
    messages: [{ id: 'm1', role: 'user', text: 'Why?', at: '2026-01-01T00:00:00.000Z' }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const streaming: FollowUpThread = { ...started, streaming: 'Because...' };
  expect(mergeFollowUp(streaming, started)).toBe(streaming);

  const answered: FollowUpThread = {
    ...started,
    state: 'idle',
    streaming: null,
    messages: [
      ...started.messages,
      { id: 'm2', role: 'assistant', text: 'Because of retries.', at: '2026-01-01T00:00:01.000Z' },
    ],
  };
  expect(mergeFollowUp(answered, started)).toBe(answered);
});
