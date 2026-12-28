import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  addDayNoteRoute,
  addTimeEntryRoute,
  changeDayNoteRoute,
  changeTimeEntryRoute,
  checkConnectionRoute,
  createWorkspaceRoute,
  listAuditRoute,
  listDayNotesRoute,
  listTicketsRoute,
  listTimeEntriesRoute,
  readAllWorkspacesTodayRoute,
  readRunningTimerRoute,
  readTicketRoute,
  readTodayRoute,
  removeDayNoteRoute,
  removeTimeEntryRoute,
  saveConnectionRoute,
  sendWorklogsRoute,
  startTimerRoute,
  stopRunningTimerRoute,
  transitionTicketRoute,
} from '@eng/contracts';
import { createJira } from '@eng/jira';
import { addWorldTicket, createFakeClock, createJiraWorld, serveJira } from '@eng/testing';
import { createTestHub, readAs, type TestHub } from '../test-hub';

// Full hub on real SQLite files talking over HTTP to local fake Jira Cloud servers.

const email = 'sam@acme.com';
const token = 'jira-super-secret-token';
const acmeSite = 'https://acme.atlassian.net';
const sideSite = 'https://side.atlassian.net';

let hub: TestHub;
let session: string;
let clock: ReturnType<typeof createFakeClock>;
let acmeWorld: ReturnType<typeof createJiraWorld>;
let sideWorld: ReturnType<typeof createJiraWorld>;
let acmeJira: ReturnType<typeof serveJira>;
let sideJira: ReturnType<typeof serveJira>;

beforeEach(async () => {
  clock = createFakeClock('2026-01-05T09:00:00.000Z');
  acmeWorld = createJiraWorld({ siteUrl: acmeSite });
  sideWorld = createJiraWorld({ siteUrl: sideSite });
  acmeJira = serveJira(acmeWorld, { email, token });
  sideJira = serveJira(sideWorld, { email, token });
  hub = await createTestHub({
    clock,
    openIssueTracker({ address, email: accountEmail, token: apiToken }) {
      const origin = address === acmeSite ? acmeJira.url.origin : sideJira.url.origin;
      return createJira({
        address: origin,
        siteUrl: address,
        email: accountEmail,
        token: apiToken,
      });
    },
  });
  session = await hub.setUp();
});

afterEach(async () => {
  acmeJira.stop(true);
  sideJira.stop(true);
  await hub.close();
});

const send = (method: string, path: string, body?: unknown) =>
  hub.request(method, path, { session, body });

async function setupWorkspace(name: string, site: string) {
  const created = await readAs(
    createWorkspaceRoute,
    await send('POST', '/api/workspaces', { name, colour: 'cobalt' }),
  );
  const inside = `/api/w/${created.id}`;
  const connection = await readAs(
    saveConnectionRoute,
    await send('POST', `${inside}/connections`, {
      service: 'jira',
      label: `${name} Jira`,
      address: `${site}/`,
      email,
      token,
    }),
  );
  return { id: created.id, inside, connection };
}

test('connects to Jira over HTTP, verifies account, lists/transitions tickets and logs audit without secrets', async () => {
  addWorldTicket(acmeWorld, {
    key: 'WEB-101',
    summary: 'Ship Day view',
    status: 'In Progress',
    statusCategory: 'in_progress',
    description: 'Build Today screen.\n\n<script>alert(1)</script>',
  });
  const { inside, connection } = await setupWorkspace('Acme', acmeSite);
  expect(connection.address).toBe(acmeSite);
  expect(connection.email).toBe(email);

  const checked = await readAs(
    checkConnectionRoute,
    await send('POST', `${inside}/connections/${connection.id}/check`),
  );
  expect(checked).toEqual({ account: 'Sam Rivera (sam@acme.com)' });

  const listed = await readAs(listTicketsRoute, await send('GET', `${inside}/tickets`));
  expect(listed.tickets).toHaveLength(1);
  expect(listed.tickets[0]?.key).toBe('WEB-101');

  const detail = await readAs(readTicketRoute, await send('GET', `${inside}/tickets/WEB-101`));
  expect(detail.description).toContain('Build Today screen.');
  expect(detail.transitions.some((item) => item.id === '31')).toBe(true);

  const moved = await readAs(
    transitionTicketRoute,
    await send('POST', `${inside}/tickets/WEB-101/transition`, { transitionId: '31' }),
  );
  expect(moved.status).toBe('In Review');

  const audit = await readAs(listAuditRoute, await send('GET', `${inside}/audit`));
  expect(audit.entries[0]).toMatchObject({
    action: 'ticket_status_changed',
    subject: 'WEB-101: In Progress to In Review on acme.atlassian.net',
  });
  expect([JSON.stringify(audit), ...hub.logLines].join('\n')).not.toContain(token);
});

test('single global running timer switches across workspaces, notifies, and survives hub restart', async () => {
  const acme = await setupWorkspace('Acme', acmeSite);
  const side = await setupWorkspace('Side', sideSite);

  const started = await readAs(
    startTimerRoute,
    await send('POST', `${acme.inside}/timer/start`, {
      ticketKey: 'WEB-10',
      ticketSummary: 'Fix auth',
    }),
  );
  expect(started.stopped).toBeNull();
  expect(started.timer).toMatchObject({ workspaceId: acme.id, ticketKey: 'WEB-10' });

  // Survives hub restart cleanly via hub.sqlite pointer.
  await hub.restart(async () => undefined);
  const afterRestart = await readAs(readRunningTimerRoute, await send('GET', '/api/timer'));
  expect(afterRestart.timer).toMatchObject({ workspaceId: acme.id, ticketKey: 'WEB-10' });

  // Starting in Side stops Acme and returns a clear stopped notice.
  clock.advance(20 * 60 * 1_000);
  const switched = await readAs(
    startTimerRoute,
    await send('POST', `${side.inside}/timer/start`, { ticketKey: 'BOX-7' }),
  );
  expect(switched.stopped).toMatchObject({
    workspaceId: acme.id,
    workspaceName: 'Acme',
    ticketKey: 'WEB-10',
    durationSeconds: 1_200,
  });
  expect(switched.timer).toMatchObject({ workspaceId: side.id, ticketKey: 'BOX-7' });

  // Stop globally.
  clock.advance(5 * 60 * 1_000);
  const stopped = await readAs(stopRunningTimerRoute, await send('POST', '/api/timer/stop'));
  expect(stopped.stopped).toMatchObject({
    workspaceId: side.id,
    ticketKey: 'BOX-7',
    durationSeconds: 300,
  });
  expect((await readAs(readRunningTimerRoute, await send('GET', '/api/timer'))).timer).toBeNull();
});

test('time entries CRUD and idempotent Jira worklog sync with edit-update and partial failure retry', async () => {
  addWorldTicket(acmeWorld, { key: 'WEB-1', summary: 'One' });
  addWorldTicket(acmeWorld, { key: 'WEB-2', summary: 'Two' });
  const acme = await setupWorkspace('Acme', acmeSite);

  const e1 = await readAs(
    addTimeEntryRoute,
    await send('POST', `${acme.inside}/time/entries`, {
      ticketKey: 'WEB-1',
      startedAt: '2026-01-05T09:00:00.000Z',
      endedAt: '2026-01-05T10:00:00.000Z',
      comment: 'First pass',
    }),
  );
  const e2 = await readAs(
    addTimeEntryRoute,
    await send('POST', `${acme.inside}/time/entries`, {
      ticketKey: 'WEB-2',
      startedAt: '2026-01-05T10:00:00.000Z',
      endedAt: '2026-01-05T10:30:00.000Z',
      comment: 'Second pass',
    }),
  );

  // Partial failure on WEB-2
  acmeWorld.failWorklogForKey = 'WEB-2';
  const partial = await readAs(
    sendWorklogsRoute,
    await send('POST', `${acme.inside}/time/worklogs`, { entryIds: [e1.id, e2.id] }),
  );
  expect(partial.results[0]?.outcome).toBe('created');
  expect(partial.results[1]?.outcome).toBe('failed');
  const wl1 = partial.results[0]?.worklogId;

  // Retry both: WEB-1 is skipped (never sent twice!), WEB-2 succeeds.
  acmeWorld.failWorklogForKey = undefined;
  const retried = await readAs(
    sendWorklogsRoute,
    await send('POST', `${acme.inside}/time/worklogs`, { entryIds: [e1.id, e2.id] }),
  );
  expect(retried.results[0]).toMatchObject({ entryId: e1.id, outcome: 'skipped', worklogId: wl1 });
  expect(retried.results[1]).toMatchObject({ entryId: e2.id, outcome: 'created' });
  expect(acmeWorld.tickets.get('WEB-1')?.worklogs).toHaveLength(1);

  // Edit WEB-1 -> modified -> resend updates SAME worklog via PUT.
  const edited = await readAs(
    changeTimeEntryRoute,
    await send('PATCH', `${acme.inside}/time/entries/${e1.id}`, {
      endedAt: '2026-01-05T11:00:00.000Z',
      comment: 'Finished WEB-1',
    }),
  );
  expect(edited.syncStatus).toBe('modified');
  const updated = await readAs(
    sendWorklogsRoute,
    await send('POST', `${acme.inside}/time/worklogs`, { entryIds: [e1.id] }),
  );
  expect(updated.results[0]).toMatchObject({ entryId: e1.id, outcome: 'updated', worklogId: wl1 });
  expect(acmeWorld.tickets.get('WEB-1')?.worklogs).toHaveLength(1);
  expect(acmeWorld.tickets.get('WEB-1')?.worklogs[0]?.timeSpentSeconds).toBe(7_200);

  // Totals & delete
  const summary = await readAs(
    listTimeEntriesRoute,
    await send('GET', `${acme.inside}/time?tz=UTC&date=2026-01-05`),
  );
  expect(summary.dayTotals.totalSeconds).toBe(9_000);

  expect(
    await readAs(
      removeTimeEntryRoute,
      await send('DELETE', `${acme.inside}/time/entries/${e2.id}`),
    ),
  ).toEqual({ done: true });
});

test('notes, Today partial Jira failure (SY-7), and read-only All Workspaces Today (DY-8)', async () => {
  addWorldTicket(acmeWorld, {
    key: 'WEB-1',
    summary: 'Acme ticket',
    statusCategory: 'in_progress',
  });
  addWorldTicket(sideWorld, {
    key: 'BOX-1',
    summary: 'Side ticket',
    statusCategory: 'in_progress',
  });
  const acme = await setupWorkspace('Acme', acmeSite);
  const side = await setupWorkspace('Side', sideSite);

  const note = await readAs(
    addDayNoteRoute,
    await send('POST', `${acme.inside}/notes`, {
      kind: 'waiting_on',
      text: 'API keys',
      person: 'Ana',
      followUpDate: '2026-01-05',
      ticketKey: 'WEB-1',
    }),
  );
  expect(
    (await readAs(listDayNotesRoute, await send('GET', `${acme.inside}/notes`))).notes,
  ).toHaveLength(1);

  // Simulate Jira outage in Acme only: notes still appear on Today, Jira source reports problem.
  acmeWorld.outage = 'down';
  const today = await readAs(readTodayRoute, await send('GET', `${acme.inside}/today?tz=UTC`));
  expect(today.needsYou.followUpsDue).toHaveLength(1);
  expect(today.ticketsInProgress).toEqual([]);
  expect(today.jiraSources[0]?.problem).toContain('503');

  // All Workspaces Today shows Side working cleanly and Acme reporting its Jira problem.
  const all = await readAs(readAllWorkspacesTodayRoute, await send('GET', '/api/today/all?tz=UTC'));
  expect(all.workspaces).toHaveLength(2);
  expect(all.workspaces.find((w) => w.workspaceId === acme.id)?.problem).toContain('503');
  expect(all.workspaces.find((w) => w.workspaceId === side.id)?.counts.inProgressTickets).toBe(1);

  // Resolve and delete note
  const resolved = await readAs(
    changeDayNoteRoute,
    await send('PATCH', `${acme.inside}/notes/${note.id}`, { resolved: true }),
  );
  expect(resolved.resolvedAt).not.toBeNull();
  expect(
    await readAs(removeDayNoteRoute, await send('DELETE', `${acme.inside}/notes/${note.id}`)),
  ).toEqual({ done: true });
});
