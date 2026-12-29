import { describe, expect, test } from 'bun:test';
import type { Notifier, SentNotification } from '@eng/core';

export interface NotifierUnderTest {
  notifier: Notifier;
  /** Returns messages delivered so far. */
  delivered(): SentNotification[];
  stop?: () => Promise<void> | void;
}

/** Shared contract tests for every Notifier implementation (fake and Web Push adapter). */
export function testNotifier(
  label: string,
  create: () => Promise<NotifierUnderTest> | NotifierUnderTest,
): void {
  describe(`Notifier (${label})`, () => {
    test('exposes a public key (or null) and delivers workspace-scoped notifications with actions', async () => {
      const underTest = await create();
      try {
        expect(
          underTest.notifier.publicKey === null ||
            (typeof underTest.notifier.publicKey === 'string' &&
              underTest.notifier.publicKey.length > 0),
        ).toBe(true);

        const message: SentNotification = {
          id: 'notice-1',
          workspaceId: 'work',
          kind: 'agent_needs_you',
          title: 'Agent needs you',
          body: 'Approve running tests?',
          url: '/w/work/agents/a1',
          tag: 'agent-a1',
          agentId: 'a1',
          questionId: 'q1',
          actions: [
            { action: 'answer:1', title: 'Yes' },
            { action: 'answer:2', title: 'No' },
          ],
        };

        await underTest.notifier.send(message);
        const sent = underTest.delivered();
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          id: 'notice-1',
          workspaceId: 'work',
          kind: 'agent_needs_you',
          title: 'Agent needs you',
          url: '/w/work/agents/a1',
          questionId: 'q1',
        });
      } finally {
        await underTest.stop?.();
      }
    });

    test('delivers review_finished and agent_failed notifications cleanly', async () => {
      const underTest = await create();
      try {
        await underTest.notifier.send({
          id: 'notice-1',
          workspaceId: 'work',
          kind: 'review_finished',
          title: 'Review finished',
          body: 'acme/web #42',
          url: '/w/work/reviews/ch-1',
          tag: 'review-ch-1',
        });
        await underTest.notifier.send({
          id: 'notice-1',
          workspaceId: 'work',
          kind: 'agent_failed',
          title: 'Agent failed',
          body: 'Could not start agent',
          url: '/w/work/agents/a2',
          tag: 'agent-a2',
          agentId: 'a2',
        });
        expect(underTest.delivered().map((item) => item.kind)).toEqual([
          'review_finished',
          'agent_failed',
        ]);
      } finally {
        await underTest.stop?.();
      }
    });
  });
}
