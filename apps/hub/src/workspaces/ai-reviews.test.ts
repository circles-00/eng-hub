import { afterEach, expect, test } from 'bun:test';
import {
  askFollowUpRoute,
  cancelAiReviewRoute,
  type LiveEvent,
  listAuditRoute,
  listChangesRoute,
  openChangeRoute,
  startAiReviewRoute,
  startBatchAiReviewsRoute,
} from '@eng/contracts';
import {
  addWorldChange,
  createFakeForge,
  createFakeMachines,
  createFakeReviewEngine,
  createFakeTicketReader,
  createForgeWorld,
  fakeFingerprint,
  requestReview,
} from '@eng/testing';
import { createTestHub, readAs, type TestHub } from '../test-hub';

const hubs: TestHub[] = [];

afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.close();
});

async function setupHub() {
  const world = createForgeWorld();
  const c1 = addWorldChange(world, {
    number: 101,
    repository: 'acme/web',
    title: 'WEB-42 Retry refunds',
    sourceBranch: 'fix/WEB-42',
  });
  const c2 = addWorldChange(world, {
    number: 102,
    repository: 'acme/web',
    title: 'Clean up logs',
    sourceBranch: 'chore/logs',
  });
  requestReview(c1, 'sam', '2026-01-03T09:00:00.000Z');
  requestReview(c2, 'sam', '2026-01-04T09:00:00.000Z');

  const { machines, device } = createFakeMachines(['laptop']);
  device('laptop').repositories.push({
    path: '/home/sam/web',
    remote: 'git@forge.example:acme/web.git',
    branch: 'main',
  });
  const fakeEngine = createFakeReviewEngine();
  const tickets = createFakeTicketReader([
    {
      key: 'WEB-42',
      title: 'Prevent double refund',
      description: 'Send an idempotency key on retries.',
      comments: [],
    },
  ]);
  const liveEvents: { workspaceId: string; event: LiveEvent }[] = [];

  const hub = await createTestHub({
    machines,
    openForge: () => createFakeForge(world),
    reviewEngine: fakeEngine.engine,
    ticketReader: tickets.reader,
    live: {
      send: (workspaceId, event) => liveEvents.push({ workspaceId, event }),
    },
  });
  hubs.push(hub);

  const session = await hub.setUp();
  const req = async (method: string, path: string, body?: unknown) =>
    hub.request(method, path, { session, body });

  const ws = (await (
    await req('POST', '/api/workspaces', { name: 'Work', colour: 'cobalt' })
  ).json()) as {
    id: string;
  };
  const inside = `/api/w/${ws.id}`;
  const conn = (await (
    await req('POST', `${inside}/connections`, {
      service: 'github',
      label: 'GitHub',
      token: 'tok',
    })
  ).json()) as { id: string };
  const project = (await (
    await req('POST', `${inside}/projects`, { connectionId: conn.id, repository: 'acme/web' })
  ).json()) as { id: string };
  await req('PATCH', `${inside}/projects/${project.id}`, { jiraKeys: ['WEB'] });
  const machine = (await (
    await req('POST', `${inside}/machines`, {
      device: 'laptop',
      login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
    })
  ).json()) as { id: string };
  await req('PUT', `${inside}/projects/${project.id}/checkouts/${machine.id}`, { folder: '~/web' });

  const lists = await readAs(listChangesRoute, await req('GET', `${inside}/changes`));
  const changeIds = lists.groups[0]?.changes.map(({ id }) => id) ?? [];

  async function waitUntil(check: () => Promise<boolean>) {
    for (let i = 0; i < 60; i += 1) {
      if (await check()) return;
      await Bun.sleep(15);
    }
    throw new Error('Timed out waiting for async AI review state');
  }

  return {
    hub,
    session,
    wsId: ws.id,
    inside,
    machineId: machine.id,
    changeIds,
    req,
    fakeEngine,
    liveEvents,
    waitUntil,
  };
}

test('runs AI review with ticket coverage, persists findings, broadcasts live events, and audits', async () => {
  const { inside, machineId, changeIds, req, fakeEngine, liveEvents, waitUntil } = await setupHub();
  const changeId = changeIds[0] ?? '';
  fakeEngine.setReview({
    steps: ['Reading src/total.ts', 'Checking WEB-42'],
    output: {
      summary: 'One missing idempotency key.',
      verdict: 'request_changes',
      findings: [
        {
          severity: 'critical',
          place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 2 },
          text: 'Pass an idempotency key on retries.',
          explanation: 'Retries can otherwise double-charge.',
          evidence: 'src/total.ts:2',
          suggestion: 'Include orderId as the idempotency key.',
          possibleDuplicateOf: null,
        },
      ],
    },
  });

  const started = await readAs(
    startAiReviewRoute,
    await req('POST', `${inside}/changes/${changeId}/ai-reviews`, { machineId }),
  );
  expect(started.state).toBe('running');

  await waitUntil(async () => {
    const opened = await readAs(
      openChangeRoute,
      await req('GET', `${inside}/changes/${changeId}?saved=yes`),
    );
    return opened.aiReview?.state === 'finished';
  });

  const opened = await readAs(
    openChangeRoute,
    await req('GET', `${inside}/changes/${changeId}?saved=yes`),
  );
  expect(opened.aiReview?.summary).toBe('One missing idempotency key.');
  expect(opened.aiReview?.ticketCoverage?.ticketKey).toBe('WEB-42');
  expect(opened.aiReview?.canFollowUp).toBe(true);
  expect(opened.remarks).toHaveLength(1);
  expect(
    liveEvents.some((e) => e.event.type === 'ai_review' && e.event.review.state === 'finished'),
  ).toBe(true);

  const audit = await readAs(listAuditRoute, await req('GET', `${inside}/audit`));
  expect(audit.entries.map((e) => e.action)).toContain('ai_review_started');
  expect(audit.entries.map((e) => e.action)).toContain('ai_review_finished');
});

test('cancels a running AI review and marks running reviews interrupted after hub restart', async () => {
  const { hub, inside, machineId, changeIds, req, fakeEngine, waitUntil } = await setupHub();
  const [firstId = '', secondId = ''] = changeIds;

  // Cancel test.
  fakeEngine.setReview({ hold: true });
  const started = await readAs(
    startAiReviewRoute,
    await req('POST', `${inside}/changes/${firstId}/ai-reviews`, { machineId }),
  );
  const cancelled = await readAs(
    cancelAiReviewRoute,
    await req('POST', `${inside}/changes/${firstId}/ai-reviews/${started.id}/cancel`),
  );
  expect(cancelled.state).toBe('cancelled');

  // Restart recovery test: start a held review on secondId, then restart the hub.
  await readAs(
    startAiReviewRoute,
    await req('POST', `${inside}/changes/${secondId}/ai-reviews`, { machineId }),
  );
  await hub.restart(async () => {
    fakeEngine.release();
  });
  const afterRestart = await readAs(
    openChangeRoute,
    await req('GET', `${inside}/changes/${secondId}?saved=yes`),
  );
  expect(afterRestart.aiReview?.state).toBe('interrupted');
  expect(afterRestart.aiReview?.problem).toContain('restarted');

  // Batch start works across both changes now.
  fakeEngine.setReview({ output: { summary: 'Batch done.' } });
  const batch = await readAs(
    startBatchAiReviewsRoute,
    await req('POST', `${inside}/ai-reviews/batch`, { changeIds, machineId }),
  );
  expect(batch.started).toHaveLength(2);
  expect(batch.skipped).toEqual([]);
  await waitUntil(async () => {
    const lists = await readAs(listChangesRoute, await req('GET', `${inside}/changes?saved=yes`));
    return lists.groups[0]?.changes.every((c) => c.aiReview?.state === 'finished') ?? false;
  });
});

test('streams follow-up answers on findings and selected lines', async () => {
  const { inside, machineId, changeIds, req, fakeEngine, liveEvents, waitUntil } = await setupHub();
  const changeId = changeIds[0] ?? '';
  fakeEngine.setFollowUp({ chunks: ['Because timeouts ', 'do not cancel the charge.'] });

  await req('POST', `${inside}/changes/${changeId}/ai-reviews`, { machineId });
  await waitUntil(async () => {
    const opened = await readAs(
      openChangeRoute,
      await req('GET', `${inside}/changes/${changeId}?saved=yes`),
    );
    return opened.aiReview?.state === 'finished';
  });
  const opened = await readAs(
    openChangeRoute,
    await req('GET', `${inside}/changes/${changeId}?saved=yes`),
  );
  const reviewId = opened.aiReview?.id ?? '';

  const thread = await readAs(
    askFollowUpRoute,
    await req('POST', `${inside}/changes/${changeId}/follow-ups`, {
      reviewId,
      place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 2 },
      question: 'Why is retry unsafe?',
    }),
  );
  expect(thread.state).toBe('answering');

  await waitUntil(async () => {
    const current = await readAs(
      openChangeRoute,
      await req('GET', `${inside}/changes/${changeId}?saved=yes`),
    );
    return current.followUps[0]?.state === 'idle';
  });

  const after = await readAs(
    openChangeRoute,
    await req('GET', `${inside}/changes/${changeId}?saved=yes`),
  );
  expect(after.followUps[0]?.messages.at(-1)?.text).toBe(
    'Because timeouts do not cancel the charge.',
  );
  expect(liveEvents.some((e) => e.event.type === 'follow_up')).toBe(true);
});
