import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  createFakeAgentRuntime,
  createFakeForge,
  createFakeMachines,
  createFakeNotifier,
  createForgeWorld,
  fakeFingerprint,
} from '@eng/testing';
import { createTestHub, type TestHub } from '../test-hub';

const { machines, device } = createFakeMachines(['laptop']);
device('laptop').repositories.push({
  path: '/home/sam/web',
  remote: 'git@forge.example:acme/web.git',
  branch: 'main',
});
const fakeAgents = createFakeAgentRuntime();
const fakeNotifier = createFakeNotifier();
let hub: TestHub;
let session: string;

beforeAll(async () => {
  const world = createForgeWorld();
  hub = await createTestHub({
    machines,
    agentRuntime: fakeAgents.runtime,
    notifier: fakeNotifier.notifier,
    openForge: () => createFakeForge(world),
  });
  session = await hub.setUp();
});

afterAll(() => hub.close());

async function send(method: string, path: string, body?: unknown) {
  const response = await hub.request(method, path, { session, body });
  if (response.status !== 200) {
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

test('agent needs_you notification includes questionId and answer:<key> approval actions', async () => {
  const workspace = (await send('POST', '/api/workspaces', {
    name: 'Work',
    colour: 'cobalt',
  })) as { id: string };
  const inside = `/api/w/${workspace.id}`;

  // Enable notifications for this workspace.
  await send('PUT', `${inside}/notifications/settings`, {
    enabled: true,
    quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'UTC' },
  });

  const connection = (await send('POST', `${inside}/connections`, {
    service: 'github',
    label: 'GitHub',
    token: 'ghp-test',
  })) as { id: string };
  const project = (await send('POST', `${inside}/projects`, {
    connectionId: connection.id,
    repository: 'acme/web',
  })) as { id: string };
  const machine = (await send('POST', `${inside}/machines`, {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  })) as { id: string };
  await send('PUT', `${inside}/projects/${project.id}/checkouts/${machine.id}`, {
    folder: '~/web',
  });

  const started = (await send('POST', `${inside}/agents`, {
    source: { kind: 'project', projectId: project.id },
    projectId: project.id,
    machineId: machine.id,
    worktree: false,
    tool: 'claude',
    model: null,
    permissions: 'manual',
    prompt: 'Run tests',
  })) as { id: string };

  while (!fakeAgents.isRunning(started.id)) await Bun.sleep(5);

  fakeAgents.set(
    started.id,
    { activity: 'asking' },
    {
      id: 'q-approve-1',
      kind: 'question',
      text: 'Allow running bun test?',
      options: [
        { key: '1', label: 'Yes', detail: null, isCurrent: true },
        { key: '2', label: 'No', detail: null, isCurrent: false },
        { key: '3', label: 'Always', detail: null, isCurrent: false },
      ],
      actions: [],
      leftOut: [],
    },
  );

  // Wait for async question lookup + notification dispatch.
  for (let i = 0; i < 40 && fakeNotifier.sent.length === 0; i += 1) {
    await Bun.sleep(10);
  }

  expect(fakeNotifier.sent).toHaveLength(1);
  expect(fakeNotifier.sent[0]).toMatchObject({
    workspaceId: workspace.id,
    kind: 'agent_needs_you',
    title: 'Run tests needs you',
    body: 'Allow running bun test?',
    url: `/w/${workspace.id}/agents/${started.id}`,
    agentId: started.id,
    questionId: 'q-approve-1',
    actions: [
      { action: 'answer:1', title: 'Yes' },
      { action: 'answer:2', title: 'No' },
    ],
  });
});
