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
  listRecentTicketsRoute,
  listTicketsRoute,
  listTimeEntriesRoute,
  readAllWorkspacesTodayRoute,
  readRunningTimerRoute,
  readTicketRecordRoute,
  readTicketRoute,
  readTodayRoute,
  removeDayNoteRoute,
  removeTimeEntryRoute,
  saveConnectionRoute,
  startTimerRoute,
  stopRunningTimerRoute,
  transitionTicketRoute,
} from '@eng/contracts';
import { newId } from '@eng/core';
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

  const listed = await readAs(
    listTicketsRoute,
    await send('GET', `${inside}/jira/${connection.id}/tickets`),
  );
  expect(listed.tickets).toHaveLength(1);
  expect(listed.tickets[0]?.key).toBe('WEB-101');

  const detail = await readAs(
    readTicketRoute,
    await send('GET', `${inside}/jira/${connection.id}/tickets/WEB-101`),
  );
  expect(detail.description).toContain('Build Today screen.');
  expect(detail.transitions.some((item) => item.id === '31')).toBe(true);

  const moved = await readAs(
    transitionTicketRoute,
    await send('POST', `${inside}/jira/${connection.id}/tickets/WEB-101/transition`, {
      transitionId: '31',
    }),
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
    entry: { ticketKey: 'WEB-10', durationSeconds: 1_200 },
  });
  expect(switched.timer).toMatchObject({ workspaceId: side.id, ticketKey: 'BOX-7' });

  // Stop globally.
  clock.advance(5 * 60 * 1_000);
  const stopped = await readAs(stopRunningTimerRoute, await send('POST', '/api/timer/stop'));
  expect(stopped.stopped).toMatchObject({
    workspaceId: side.id,
    entry: { ticketKey: 'BOX-7', durationSeconds: 300 },
  });
  expect((await readAs(readRunningTimerRoute, await send('GET', '/api/timer'))).timer).toBeNull();
});

test('time logged by hand is kept as entered, totalled, edited and deleted, and Jira never hears of it', async () => {
  const { inside, connection } = await setupWorkspace('Acme', acmeSite);
  const log = (spent: unknown, rest = {}) =>
    send('POST', `${inside}/time/entries`, {
      entryId: newId(),
      ticketKey: 'WEB-1',
      spent,
      ...rest,
    });
  const onDay = { kind: 'day', day: '2026-01-05', seconds: 5_400 } as const;
  const added = await readAs(
    addTimeEntryRoute,
    await log(onDay, { ticketSummary: 'One', connectionId: connection.id, comment: 'First pass' }),
  );
  expect(added).toMatchObject({ spent: onDay, connectionId: connection.id });
  const timed = {
    kind: 'clock',
    startedAt: '2026-01-05T09:00:00.000Z',
    endedAt: '2026-01-05T10:00:00.000Z',
  } as const;
  const second = await readAs(addTimeEntryRoute, await log(timed));

  for (const refusedInput of [
    { ...onDay, seconds: 0 },
    { ...onDay, seconds: 86_401 },
    { ...onDay, day: '2026-02-30' },
    { ...timed, endedAt: timed.startedAt },
    { ...timed, endedAt: null },
  ]) {
    expect((await log(refusedInput)).status).toBe(400);
  }

  const edited = await readAs(
    changeTimeEntryRoute,
    await send('PATCH', `${inside}/time/entries/${added.id}`, {
      spent: { ...onDay, seconds: 7_200 },
    }),
  );
  expect(edited).toMatchObject({ comment: 'First pass', spent: { seconds: 7_200 } });

  await hub.restart(async () => undefined);
  const read = async () =>
    readAs(listTimeEntriesRoute, await send('GET', `${inside}/time?tz=UTC&date=2026-01-05`));
  expect((await read()).dayTotals.totalSeconds).toBe(10_800);
  const recent = await readAs(
    listRecentTicketsRoute,
    await send('GET', `${inside}/recent-tickets`),
  );
  expect(recent.tickets.map(({ ticketKey }) => ticketKey)).toEqual(['WEB-1', 'WEB-1']);

  expect(
    await readAs(removeTimeEntryRoute, await send('DELETE', `${inside}/time/entries/${second.id}`)),
  ).toEqual({ done: true });
  // A late request brings a deleted one back neither now nor after a restart.
  await hub.restart(async () => undefined);
  expect((await log(timed, { entryId: second.id })).status).toBe(409);
  expect((await read()).dayEntries.map(({ id }) => id)).toEqual([added.id]);
  expect(acmeWorld.requests).toBe(0);
  const audit = await readAs(listAuditRoute, await send('GET', `${inside}/audit`));
  expect(audit.entries.map(({ action }) => action)).toEqual([
    'connection_saved',
    'workspace_created',
  ]);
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
  await setupWorkspace('Side', sideSite);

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
  const tickets = await send('GET', `${acme.inside}/jira/${acme.connection.id}/tickets`);
  expect(tickets.status).toBe(502);
  expect(await tickets.text()).toContain('503');

  const all = await readAs(readAllWorkspacesTodayRoute, await send('GET', '/api/today/all?tz=UTC'));
  expect(all.workspaces).toHaveLength(2);
  expect(all.workspaces.map(({ counts }) => counts.needsYou)).toEqual([1, 0]);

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

test('a slow Jira holds up neither Today nor a ticket’s own time and notes', async () => {
  addWorldTicket(acmeWorld, { key: 'WEB-1', summary: 'Slow' });
  const { inside, connection } = await setupWorkspace('Acme', acmeSite);
  await send('POST', `${inside}/timer/start`, { ticketKey: 'WEB-1', connectionId: connection.id });
  await send('POST', `${inside}/notes`, { kind: 'blocker', text: 'No access', ticketKey: 'WEB-1' });
  acmeWorld.delayMs = 1_000;

  const tickets = send('GET', `${inside}/jira/${connection.id}/tickets`);
  const today = await readAs(readTodayRoute, await send('GET', `${inside}/today?tz=UTC`));
  expect(today.runningTimer?.ticketKey).toBe('WEB-1');
  const record = await readAs(
    readTicketRecordRoute,
    await send('GET', `${inside}/ticket-record?ticketKey=WEB-1`),
  );
  expect(record.notes.map(({ text }) => text)).toEqual(['No access']);
  // Jira is still at it.
  expect(await Promise.race([tickets, 'waiting'])).toBe('waiting');
  expect((await tickets).status).toBe(200);
});
