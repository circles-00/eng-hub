import { expect, test } from 'bun:test';
import { createFakeClock, createFakeReviewTools, createFakeWorkspaceContexts } from '@eng/testing';
import { readToolUsage, refreshToolUsage } from '../index';

/** What the page shows for a tool after its machine answered with this. */
async function setUp(sections: { agy?: string; codex?: string }) {
  const clock = createFakeClock('2026-12-29T12:00:00.000Z');
  const workspace = createFakeWorkspaceContexts(clock).create('acme');
  const { reviewTools, setUsageProbe } = createFakeReviewTools();
  workspace.machines.save({
    ...{ id: 'm1', device: 'laptop', system: 'linux', login: null, ownClaude: false },
    ...{ check: null, library: null },
  });
  setUsageProbe(
    `===AGY===\n${sections.agy ?? ''}\n===CODEX===\n${sections.codex ?? ''}\n===CLAUDE===\n===END===`,
  );
  const services = { clock, reviewTools, isOnline: () => true };
  await refreshToolUsage(workspace, services);
  const read = (tool: string) =>
    readToolUsage(workspace, services).items.find((item) => item.tool === tool);
  return { clock, read };
}

const agySaid = (text: string, exit = 0) => ({ agy: `${text}\n===AGY_EXIT:${exit}===` });

test.each([
  [agySaid('backend unavailable', 3), 'unavailable', /backend unavailable/],
  [agySaid('', 124), 'unavailable', /did not answer in time/],
  [agySaid('Error: not signed in', 1), 'signed_out', /agy login/],
])(
  'a tool that fails to tell its usage is not shown as fine: %j',
  async (sections, status, problem) => {
    const { read } = await setUp(sections);
    expect(read('agy')).toMatchObject({
      ...{ status, quotas: [] },
      problem: expect.stringMatching(problem),
    });
  },
);

test.each([
  {},
  agySaid('{"plan":"Pro","somethingNew":[{"left":0.4}]}'),
  agySaid('You have plenty left'),
])('what nobody can read for certain is not known: %j', async (sections) => {
  const { read } = await setUp(sections);
  expect(read('agy')).toMatchObject({ status: 'unknown', quotas: [], problem: null });
});

test('figures of a tool show as it gave them', async () => {
  const { read } = await setUp(
    agySaid('{"plan":"Pro","quotas":[{"label":"Gemini Pro","usedPercent":90}]}'),
  );
  expect(read('agy')).toMatchObject({
    ...{ status: 'warning', plan: 'Pro' },
    quotas: [{ label: 'Gemini Pro', usedPercent: 90, remainingText: '10% left' }],
  });
});

test('figures of Codex say when they are from, and end when their window does', async () => {
  const seconds = (time: string) => Date.parse(time) / 1_000;
  const { clock, read } = await setUp({
    codex: [
      'SESSIONS:3',
      'LAST_AT:2026-12-29T11:00:00Z',
      'LIMITS_AT:2026-12-29T10:00:00.000Z',
      `"rate_limits":{"primary":{"used_percent":91,"window_minutes":300,"resets_at":${seconds('2026-12-29T13:00:00Z')}},"secondary":{"used_percent":20,"window_minutes":10080,"resets_at":${seconds('2027-01-02T00:00:00Z')}}}`,
    ].join('\n'),
  });
  expect(read('codex')).toMatchObject({
    ...{ status: 'warning', figuresFrom: '2026-12-29T10:00:00.000Z' },
    quotas: [
      { label: '5-hour window', usedPercent: 91 },
      { label: 'Weekly window', usedPercent: 20 },
    ],
  });
  clock.advance(2 * 3_600_000);
  expect(read('codex')).toMatchObject({
    status: 'ok',
    quotas: [
      { label: '5-hour window', usedPercent: null, resetsAt: null },
      { label: 'Weekly window', usedPercent: 20 },
    ],
  });
  clock.advance(7 * 24 * 3_600_000);
  expect(read('codex')?.status).toBe('unknown');
});
