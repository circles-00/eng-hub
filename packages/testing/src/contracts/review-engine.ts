import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FollowUpRequest, ReviewEngine, ReviewRequest } from '@eng/core';

export interface ReviewEngineUnderTest {
  engine: ReviewEngine;
  /** Builds a valid review request pointing at a real/fake checkout and commit. */
  makeReviewRequest(overrides?: Partial<ReviewRequest>): ReviewRequest;
  /** Makes the next review pause mid-run so cancellation can be tested. */
  holdNextReview(): void;
  /** Makes the review's session unavailable for follow-ups. */
  expireSessions(): void;
  stop(): Promise<unknown>;
}

/** Shared contract suite run against both the fake and the real Claude adapter. */
export function testReviewEngine(name: string, create: () => Promise<ReviewEngineUnderTest>) {
  describe(`ReviewEngine: ${name}`, () => {
    let fixture: ReviewEngineUnderTest;

    beforeEach(async () => {
      fixture = await create();
    });

    afterEach(async () => {
      await fixture.stop();
    });

    test('runs a review, reports progress, returns structured findings and ticket coverage', async () => {
      const steps: string[] = [];
      const request = fixture.makeReviewRequest({
        ticket: {
          key: 'WEB-42',
          title: 'Prevent double refund',
          description: 'Send an idempotency key on retries.',
          comments: [],
        },
        onProgress: (step) => steps.push(step),
      });
      const result = await fixture.engine.review(request);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(steps.length).toBeGreaterThan(0);
      expect(result.value.summary.length).toBeGreaterThan(0);
      expect(['approve', 'request_changes', 'comment']).toContain(result.value.verdict);
      expect(result.value.ticketCoverage?.ticketKey).toBe('WEB-42');
      expect(result.value.sessionId).toBeTruthy();
    });

    test('cancels an in-flight review cleanly', async () => {
      fixture.holdNextReview();
      const request = fixture.makeReviewRequest({ reviewId: 'cancel-me' });
      const running = fixture.engine.review(request);
      await Bun.sleep(40);
      await fixture.engine.cancel('cancel-me');
      const result = await running;
      expect(result).toEqual({ ok: false, problem: { kind: 'cancelled' } });
    });

    test('streams a follow-up answer with the review session and handles expired sessions', async () => {
      const reviewed = await fixture.engine.review(fixture.makeReviewRequest());
      expect(reviewed.ok).toBe(true);
      if (!reviewed.ok || !reviewed.value.sessionId) return;

      const base = fixture.makeReviewRequest();
      const chunks: string[] = [];
      const followUpReq: FollowUpRequest = {
        turnId: 'turn-1',
        reviewId: base.reviewId,
        workspaceId: base.workspaceId,
        machine: base.machine,
        checkoutFolder: base.checkoutFolder,
        claudeFolder: base.claudeFolder,
        libraryFolder: base.libraryFolder,
        rulesText: base.rulesText,
        headCommit: base.headCommit,
        sessionId: reviewed.value.sessionId,
        context: {
          place: { kind: 'change' },
          finding: null,
          codeExcerpt: null,
          previousMessages: [],
        },
        question: 'Why does this retry loop risk a double refund?',
        onChunk: (chunk) => chunks.push(chunk),
      };
      const answered = await fixture.engine.followUp(followUpReq);
      expect(answered.ok).toBe(true);
      if (answered.ok) {
        expect(answered.value.text.length).toBeGreaterThan(0);
        expect(chunks.join('')).toContain(answered.value.text.slice(0, 10));
      }

      fixture.expireSessions();
      const expired = await fixture.engine.followUp({ ...followUpReq, turnId: 'turn-2' });
      expect(expired.ok).toBe(false);
      if (!expired.ok) expect(expired.problem.kind).toBe('session_unavailable');
    });
  });
}
